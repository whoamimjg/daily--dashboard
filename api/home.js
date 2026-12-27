const fs=require('node:fs')
const path=require('node:path')
const {randomBytes}=require('node:crypto')
const auth=require('../lib/auth')
const dashboard=fs.readFileSync(path.join(process.cwd(),'lib/dashboard.html'),'utf8')
const login=fs.readFileSync(path.join(process.cwd(),'lib/login.html'),'utf8')

module.exports=function home(req,res){
  const nonce=randomBytes(18).toString('base64')
  res.setHeader('Cache-Control','private, no-store')
  // Keep the Origin header on same-site form POSTs while suppressing external referrers.
  res.setHeader('Referrer-Policy','same-origin')
  res.setHeader('Content-Security-Policy',`default-src 'none'; style-src 'unsafe-inline'; connect-src 'self'; script-src 'nonce-${nonce}'; frame-ancestors 'none'; form-action 'self'; base-uri 'none'`)
  if(!auth.configured())return res.status(503).end('Private dashboard login is pending configuration.')
  let error=''
  if(req.method==='POST'){
    const host=req.headers.host
    if(!host||req.headers.origin!=='https://'+host)return res.status(403).end('Invalid sign-in origin.')
    const logout=req.body?.action==='logout'
    if(logout||auth.credentials(req.body)){
      res.setHeader('Set-Cookie',logout?auth.clear:auth.issue(host))
      return res.redirect(303,'/')
    }
    res.status(401)
    error='Check your username and password and try again.'
  }else if(!['GET','HEAD'].includes(req.method))return res.status(405).end()
  const until=error?0:auth.expires(req)
  const html=until?dashboard.replace('__EXPIRES__',String(until)):login.replace('__ERROR__',error)
  res.setHeader('Content-Type','text/html; charset=utf-8')
  res.end(html.replace('__NONCE__',nonce))
}
