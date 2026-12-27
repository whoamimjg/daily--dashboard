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
    scope: work ? 'offline_access User.Read Mail.ReadBasic' : 'https://www.googleapis.com/auth/gmail.metadata'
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
  if (reason === 'accessNotConfigured' || reasons.includes('SERVICE_DISABLED'))
    return 'Enable the Gmail API in the Google Cloud project for this client, then retry.'
  if (response.status === 429 || ['rateLimitExceeded','userRateLimitExceeded','dailyLimitExceeded'].includes(reason))
    return 'Gmail request limit reached. Try again later.'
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
async function readMail(c) {
  const signal = AbortSignal.timeout(18000)
  const {access_token} = await exchange(c,{grant_type:'refresh_token',refresh_token:c.refresh_token},signal)
  if(!access_token) throw new Error('Sign in again')
  const get = url => request(url,{signal,headers:{Authorization:'Bearer '+access_token}})
  const profile = await get(c.work ? graph+'?$select=mail,userPrincipalName' : gmail+'/profile')
  const me = normalize(c.work ? profile.mail || profile.userPrincipalName : profile.emailAddress)
  if(!me) throw new Error('Missing address')
  const messages = []
  let partial = false
  if(c.work){
    const page = await get(graph+'/mailFolders/inbox/messages?$filter=isRead%20eq%20false&$top=100&$select=from,subject,receivedDateTime,toRecipients')
    partial = Boolean(page['@odata.nextLink'])
    for(const m of page.value){
      if(!m.toRecipients?.some(r=>normalize(r.emailAddress?.address)===me)) continue
      messages.push({from:m.from?.emailAddress?.name || m.from?.emailAddress?.address,subject:m.subject,date:Date.parse(m.receivedDateTime)})
    }
  } else {
    const page = await get(gmail+'/messages?labelIds=INBOX&labelIds=UNREAD&maxResults=50')
    partial = Boolean(page.nextPageToken)
    const ids = page.messages || []
    for(let i=0;i<ids.length;i+=8){
      const batch = await Promise.allSettled(ids.slice(i,i+8).map(async ({id})=>{
        const m = await get(gmail+'/messages/'+encodeURIComponent(id)+'?format=metadata&metadataHeaders=To&metadataHeaders=From&metadataHeaders=Subject')
        if(!['INBOX','UNREAD'].every(l=>m.labelIds.includes(l))) return
        const headers = name=>m.payload.headers.filter(h=>h.name.toLowerCase()===name).map(h=>h.value)
        const to = headers('to').join(', ')
        if(!to) return
        const parsed = addresses.parseAddressList({input:to,rfc6532:true})
        if(!parsed){partial=true;return}
        if(!parsed.flatMap(r=>r.addresses || [r]).some(r=>normalize(r.address)===me)) return
        const from = headers('from')[0]
        messages.push({from:from && (addresses.parseOneAddress(from)?.name || from),subject:headers('subject')[0],date:Number(m.internalDate)})
      }))
      const failed = batch.find(r=>r.status==='rejected' && r.reason instanceof MailError)
      if(failed && !messages.length && batch.every(r=>r.status==='rejected')) throw failed.reason
      if(batch.some(r=>r.status==='rejected')) partial=true
    }
  }
  return {messages,partial}
}
module.exports={MailError,config,exchange,readMail}
