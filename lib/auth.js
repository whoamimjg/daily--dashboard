const {createHash,createHmac,randomBytes,scryptSync,timingSafeEqual}=require('node:crypto')
const name='__Host-daybreak'
const lifetime=12*60*60*1000
const flags='; Path=/; Secure; HttpOnly; SameSite=Lax'
const digest=value=>createHash('sha256').update(value).digest()
const equal=(a,b)=>timingSafeEqual(digest(a),digest(b))
const configured=()=>Boolean(process.env.DASHBOARD_USER&&process.env.DASHBOARD_PASSWORD)
let cache
function signature(host,payload){
  const {DASHBOARD_USER:user,DASHBOARD_PASSWORD:password}=process.env
  // Share a signing key across serverless instances, rotating with the login.
  const material=JSON.stringify([user,password])
  if(cache?.material!==material){
    cache={material,key:scryptSync(material,'daybreak/session/v1',32)}
  }
  return createHmac('sha256',cache.key).update(JSON.stringify([host,payload])).digest('base64url')
}
function issue(host){
  if(!configured()||!host)throw new Error('Login not configured')
  const payload=(Date.now()+lifetime)+'.'+randomBytes(24).toString('base64url')
  return name+'='+payload+'.'+signature(host,payload)+flags
}
function expires(req){
  if(!configured()||!req.headers.host)return 0
  const value=req.headers.cookie?.split(/;\s*/).find(v=>v.startsWith(name+'='))?.slice(name.length+1)
  if(!/^\d{13}\.[\w-]{32}\.[\w-]{43}$/.test(value||''))return 0
  const [until,nonce,mac]=value.split('.')
  if(Number(until)<=Date.now()||!equal(mac,signature(req.headers.host,until+'.'+nonce)))return 0
  return Number(until)
}
function credentials(body){
  return configured()&&typeof body?.username==='string'&&typeof body?.password==='string'&&
    equal(JSON.stringify([body.username,body.password]),JSON.stringify([process.env.DASHBOARD_USER,process.env.DASHBOARD_PASSWORD]))
}
function authenticate(req,res){
  res.setHeader('Cache-Control','private, no-store')
  if(expires(req))return true
  if(!configured())return void res.status(503).end('Private dashboard login is pending configuration.')
  return void res.status(401).end('Sign in required.')
}
module.exports=Object.assign(authenticate,{configured,credentials,expires,issue,clear:name+'='+flags+'; Max-Age=0'})
