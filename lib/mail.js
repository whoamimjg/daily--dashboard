const addresses = require('email-addresses')
const gmail = 'https://gmail.googleapis.com/gmail/v1/users/me'
const graph = 'https://graph.microsoft.com/v1.0/me'
function config(account) {
  const work = account === 'Work'
  const prefix = work ? 'MS' : 'GOOGLE'
  const ms = 'https://login.microsoftonline.com/' + encodeURIComponent(process.env.MS_TENANT || 'organizations') + '/oauth2/v2.0/'
  return {
    account, prefix, work,
    client_id: process.env[prefix+'_CLIENT_ID']?.trim(),
    client_secret: process.env[prefix+'_CLIENT_SECRET']?.trim(),
    refresh_token: process.env[prefix+'_REFRESH_TOKEN']?.trim(),
    authorize: work ? ms+'authorize' : 'https://accounts.google.com/o/oauth2/v2/auth',
    token: work ? ms+'token' : 'https://oauth2.googleapis.com/token',
    scope: work ? 'offline_access User.Read Mail.ReadWrite' : 'https://www.googleapis.com/auth/gmail.modify'
  }
}
// Only return fixed messages. Provider errors may contain private information.
class MailError extends Error {}
async function gmailFailure(response, tokenRequest) {
  let error
  try { error = (await response.json()).error } catch {}
  const reason = error?.errors?.[0]?.reason
  const reasons = error?.details?.map?.(item=>item.reason) || []
  if (error === 'invalid_grant')
    return 'Google rejected the refresh token. Reconnect Gmail, replace GOOGLE_REFRESH_TOKEN and redeploy.'
  if (error === 'invalid_client' || error === 'unauthorized_client')
    return 'Google rejected the OAuth client. Check GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET, then redeploy.'
  if (reason === 'accessNotConfigured' || reasons.includes('SERVICE_DISABLED')) {
    // Only accept the numeric consumer reported by Google, never a provider-supplied URL.
    const info = error.details?.find?.(item=>item.reason==='SERVICE_DISABLED')
    const project = /^projects\/([0-9]{1,20})$/.exec(info?.metadata?.consumer)?.[1]
    const failure = new MailError(project
      ? 'Google reports Gmail API disabled for project '+project+'. Enable it there, then refresh.'
      : 'Enable the Gmail API in the Google Cloud project for this client, then retry.')
    failure.gmailSetup = true
    failure.project = project
    throw failure
  }
  if (response.status === 429 || ['rateLimitExceeded','userRateLimitExceeded','dailyLimitExceeded'].includes(reason))
  {
    const failure=new MailError('Gmail request limit reached.')
    const retry=response.headers?.get('retry-after')
    const seconds=Number(retry)||Math.ceil((Date.parse(retry)-Date.now())/1000)
    failure.retryAfter=Math.max(60,seconds||0)
    throw failure
  }
  if (response.status >= 500) return 'Google is temporarily unavailable. Try again later.'
  if (reason === 'insufficientPermissions' || reasons.includes('ACCESS_TOKEN_SCOPE_INSUFFICIENT'))
    return 'Missing Gmail permission. Reconnect and grant access to message headers.'
  if (response.status === 401) return 'Google authorization expired. Reconnect Gmail.'
  if (response.status === 403) return 'Google denied access. Check Gmail API access and account permissions.'
  return (tokenRequest ? 'Google token exchange' : 'Gmail request')+' failed (HTTP '+response.status+').'
}
async function request(url, options) {
  const response = await fetch(url,{...options, redirect:'error'})
  if(!response.ok && (url.startsWith(gmail) || url==='https://oauth2.googleapis.com/token'))
    throw new MailError(await gmailFailure(response, options.method==='POST'))
  if(!response.ok) throw new Error('Mailbox request failed')
  return response.json()
}
function exchange({token, client_id, client_secret}, fields, signal) {
  return request(token,{method:'POST',signal,body:new URLSearchParams({client_id,client_secret,...fields})})
}
const normalize = value => value?.trim().toLowerCase()
async function readMail(c, trashId) {
  const signal = AbortSignal.timeout(18000)
  const {access_token} = await exchange(c,{grant_type:'refresh_token',refresh_token:c.refresh_token},signal)
  if(!access_token) throw new Error('Sign in again')
  const get = url => request(url,{signal,headers:{Authorization:'Bearer '+access_token}})
  const profile = await get(c.work ? graph+'?$select=mail,userPrincipalName' : gmail+'/profile')
  const me = normalize(c.work ? profile.mail || profile.userPrincipalName : profile.emailAddress)
  if(!me) throw new Error('Missing address')
  const messages = []
  let partial = false, more = false
  if(c.work){
    const page = await get(graph+'/mailFolders/inbox/messages?$filter=isRead%20eq%20false&$top=100&$select=from,subject,receivedDateTime,toRecipients,id,webLink')
    partial = Boolean(page['@odata.nextLink'])
    for(const m of page.value){
      if(!m.toRecipients?.some(r=>normalize(r.emailAddress?.address)===me)) continue
      const link = /^https:\/\/outlook\.(office|office365)\.com\//i.test(m.webLink) ? m.webLink :
        'https://outlook.office.com/mail/deeplink/read/'+encodeURIComponent(m.id)
      messages.push({id:m.id,link,from:m.from?.emailAddress?.name || m.from?.emailAddress?.address,subject:m.subject,date:Date.parse(m.receivedDateTime)})
    }
  } else {
    // Verify one selected message directly instead of rescanning the inbox.
    if(trashId!==undefined&&!/^[a-zA-Z0-9_-]+$/.test(trashId))throw new MailError('Invalid Gmail message ID.')
    const page = trashId!==undefined?{messages:[{id:trashId}]}:await get(gmail+'/messages?labelIds=INBOX&labelIds=UNREAD&maxResults=50')
    more = Boolean(page.nextPageToken)
    const ids = page.messages || []
    for(let i=0;i<ids.length;i+=8){
      const batch = await Promise.allSettled(ids.slice(i,i+8).map(async ({id})=>{
        const m = await get(gmail+'/messages/'+encodeURIComponent(id)+'?format=metadata&metadataHeaders=To&metadataHeaders=From&metadataHeaders=Subject')
        if(trashId!==undefined&&m.id!==trashId)return
        if(!['INBOX','UNREAD'].every(l=>m.labelIds.includes(l))) return
        const headers = name=>m.payload.headers.filter(h=>h.name.toLowerCase()===name).map(h=>h.value)
        const to = headers('to').join(', ')
        if(!to) return
        const parsed = addresses.parseAddressList({input:to,rfc6532:true})
        if(!parsed){partial=true;return}
        if(!parsed.flatMap(r=>r.addresses || [r]).some(r=>normalize(r.address)===me)) return
        const from = headers('from')[0]
        const link = 'https://mail.google.com/mail/u/?authuser='+encodeURIComponent(me)+'#all/'+encodeURIComponent(m.threadId || id)
        messages.push({id,link,from:from && (addresses.parseOneAddress(from)?.name || from),subject:headers('subject')[0],date:Number(m.internalDate)})
      }))
      const limited=batch.find(r=>r.status==='rejected'&&r.reason?.retryAfter)
      if(limited)throw limited.reason
      const failed = batch.find(r=>r.status==='rejected' && r.reason instanceof MailError)
      if(failed && !messages.length && batch.every(r=>r.status==='rejected')) throw failed.reason
      if(batch.some(r=>r.status==='rejected')) partial=true
    }
  }
  if (trashId !== undefined) {
    // Check current unread inbox membership and To recipients again before moving.
    if (!messages.some(m=>m.id===trashId))
      throw new MailError('Message no longer listed. Refresh and try again.')
    const id = encodeURIComponent(trashId)
    const url = c.work ? graph+'/messages/'+id+'/move' : gmail+'/messages/'+id+'/trash'
    const response = await fetch(url,{
      method:'POST', redirect:'error', signal,
      headers:{Authorization:'Bearer '+access_token,...(c.work?{'Content-Type':'application/json'}:{})},
      body:c.work ? JSON.stringify({destinationId:'deleteditems'}) : undefined
    })
    if(!c.work&&!response.ok)throw new MailError(await gmailFailure(response,false))
    if ([401,403].includes(response.status))
      throw new MailError('Move denied. Reconnect this account with mail modification permission, update its refresh token and redeploy.')
    if (!response.ok) throw new MailError('Move failed. Refresh to check your inbox.')
    return {moved:true}
  }
  if(more)return {messages,partial:true,more:true,skipped:partial}
  return {messages,partial}
}
module.exports={MailError,config,exchange,readMail}
