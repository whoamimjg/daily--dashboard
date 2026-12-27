const test=require('node:test')
const assert=require('node:assert/strict')
const home=require('../api/home')
const auth=require('../lib/auth')
const host='daybreak.example'
Object.assign(process.env,{DASHBOARD_USER:'demo',DASHBOARD_PASSWORD:'test-login'})
function visit(method='GET',body={},cookie='',origin='https://'+host){
 const res={code:200,setHeader(k,v){this[k]=v;return this},status(n){this.code=n;return this},end(html){this.html=html},redirect(n,url){this.code=n;this.url=url}}
 home({method,headers:{host,origin,cookie},body},res)
 return res
}
const credentials={username:'demo',password:'test-login'}
test('public page has autofill fields and no dashboard data or Basic prompt',()=>{
 const res=visit()
 assert.equal(res.code,200)
 assert.match(res.html,/autocomplete="username"/)
 assert.match(res.html,/autocomplete="current-password"/)
 assert.doesNotMatch(res.html,/Michael|api\/mail|__NONCE__/)
 assert.equal(res['WWW-Authenticate'],undefined)
})
test('login rejects invalid credentials and cross-site form submissions',()=>{
 assert.equal(visit('POST',{...credentials,password:'incorrect'}).code,401)
 assert.equal(visit('POST',credentials,'','https://other.example').code,403)
})
test('login issues a session cookie, permits access and logout clears it',()=>{
 const res=visit('POST',credentials)
 assert.equal(res.code,303)
 const header=res['Set-Cookie']
 assert.match(header,/Secure; HttpOnly; SameSite=Lax/)
 assert.doesNotMatch(header,/Expires|Max-Age|test-login/)
 const cookie=header.split(';')[0]
 const dashboard=visit('GET',{},cookie)
 assert.match(dashboard.html,/Sign out/)
 assert.doesNotMatch(dashboard.html,/__EXPIRES__|__NONCE__/)
 new Function(dashboard.html.split(/<script[^>]*>/)[1].split('</script>')[0])
 assert.match(visit('POST',{action:'logout'},cookie)['Set-Cookie'],/Max-Age=0/)
})
test('tampered, expired and wrong-host sessions fail',t=>{
 const cookie=auth.issue(host).split(';')[0]
 const valid=(cookie,host)=>auth.expires({headers:{cookie,host}})
 assert.equal(valid(cookie+'x',host),0)
 assert.equal(valid(cookie,'other.example'),0)
 const now=Date.now()
 t.mock.method(Date,'now',()=>now+13*3600000)
 assert.equal(valid(cookie,host),0)
})
test('login and logout pages preserve same-origin form submissions and reject opaque origins',()=>{
 const cookie=auth.issue(host).split(';')[0]
 for(const session of ['',cookie]){
  assert.equal(visit('GET',{},session)['Referrer-Policy'],'same-origin')
  const body=session?{action:'logout'}:credentials
  assert.equal(visit('POST',body,session,'null').code,403)
  assert.equal(visit('POST',body,session,'').code,403)
  assert.equal(visit('POST',body,session,'https://'+host).code,303)
 }
})
