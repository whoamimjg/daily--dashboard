const {tickConfig,authorizeTasks}=require('../lib/tasks')
const authenticate = require('../lib/auth')
const {calendarConfig} = require('../lib/calendar')
const {config,exchange} = require('../lib/mail')
const {randomBytes,createHash} = require('node:crypto')
const random = ()=>randomBytes(32).toString('base64url')
module.exports = async (req,res)=>{
  if(!authenticate(req,res)) return
  res.setHeader('Referrer-Policy','no-referrer')
  const nonce=random()
  res.setHeader('Content-Security-Policy',`default-src 'none'; frame-ancestors 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'`)
  const host=process.env.VERCEL_PROJECT_PRODUCTION_URL
  if(!host || !/^[a-z0-9.-]+$/i.test(host) || process.env.VERCEL_ENV!=='production')
    return res.status(400).end('Open the account connection from the production dashboard to connect.')
  const redirect_uri='https://'+host+'/api/connect'
  const {account,state,code}=req.query
  const cookie='__Host-mail'
  const [key,id,verifier,savedPanel]=(req.headers.cookie?.split(/; */).find(x=>x.startsWith(cookie+'='))?.slice(cookie.length+1)||'').split('.')
  const calendar=(account?req.query.panel:savedPanel)==='Calendar'
  const tasks=account?account==='TickTick':key==='TickTick'
  const panel=tasks?'Tasks':calendar?'Calendar':'Mail'
  const settings=tasks?tickConfig:calendar?calendarConfig:config
  const page=html=>res.setHeader('Content-Type','text/html; charset=utf-8').end(`<!doctype html><meta name="viewport" content="width=device-width"><title>Connect ${panel}</title>
    <style>body{background:#101128;color:white;font:16px/1.6 system-ui;max-width:540px;margin:10vh auto;padding:20px;overflow-wrap:anywhere}a,button{color:#ccbaff}button{background:#493299;padding:12px;border:none;border-radius:8px;cursor:pointer}</style>
    <h1>Connect ${panel}</h1>${html}<p><a href="/#${panel}">Return to ${panel}</a></p>`)
  const setCookie=(value,age)=>res.setHeader('Set-Cookie',cookie+'='+value+'; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age='+age)
  if(['Work','Personal','TickTick'].includes(account)){
    if(req.headers.host!==host) return res.redirect(302,redirect_uri+'?account='+account+'&panel='+panel)
    const c=settings(account)
    if(tasks&&(!c.client_id||!c.client_secret))return page(`<p>Register your app at <a href="https://developer.ticktick.com/manage" target="_blank" rel="noopener">TickTick Developer</a> using this redirect URI.</p><code>${redirect_uri}</code><p>Save TICKTICK_CLIENT_ID and TICKTICK_CLIENT_SECRET in Vercel Production, redeploy, then return to Tasks.</p>`)
    if(!c.client_id || !c.client_secret) return page(`<p>Register a Web application in ${c.work?'Microsoft Entra':'Google Cloud'}. Use this exact redirect URI.</p><code>${redirect_uri}</code><p>Save ${c.work?'MS':'GOOGLE'}_CLIENT_ID and ${c.work?'MS':'GOOGLE'}_CLIENT_SECRET in Vercel Production environment variables, redeploy and return here to sign in.</p>`)
    const verifier=random(), id=random()
    setCookie([account,id,verifier,panel].join('.'),600)
    const query=new URLSearchParams({client_id:c.client_id,redirect_uri,response_type:'code',scope:c.scope,state:id,
      ...(tasks?{}:{code_challenge:createHash('sha256').update(verifier).digest('base64url'),code_challenge_method:'S256',
      ...(c.work?{prompt:'select_account'}:{prompt:'consent',access_type:'offline'})})})
    return res.redirect(302,c.authorize+'?'+query)
  }
  setCookie('',0)
  if(!id || state!==id || !verifier || !['Work','Personal','TickTick'].includes(key) || typeof code!=='string' || req.headers.host!==host)
    return page('Sign-in was cancelled or expired. Start again from the dashboard.')
  const c=settings(key)
  try{
    const credential=tasks?await authorizeTasks(c,code,redirect_uri):(await exchange(c,{grant_type:'authorization_code',code,code_verifier:verifier,redirect_uri},AbortSignal.timeout(10000))).refresh_token
    if(!credential) throw new Error()
    const encoded=Buffer.from(credential).toString('base64')
    return page(`<p>Save this private credential as <b>${tasks?'TICKTICK_TOKEN':c.prefix+'_REFRESH_TOKEN'}</b> in Vercel Production environment variables. Paste it only there, then redeploy. Clear your clipboard afterward.</p>
      <button>Copy private credential</button><script nonce="${nonce}">history.replaceState(null,'','/api/connect')
      document.querySelector('button').onclick=async function(){await navigator.clipboard.writeText(atob('${encoded}'));this.textContent='Copied to clipboard'}</script>`)
  }catch{return page('Could not complete authorization. Check your app settings and try again.')}
}
