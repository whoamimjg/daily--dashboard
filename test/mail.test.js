const test=require('node:test')
const assert=require('node:assert/strict')
const {readMail,config}=require('../lib/mail')
function simulate(t,handler){
 t.mock.method(global,'fetch',async url=>({ok:true,json:()=>url.endsWith('token')?{access_token:'test'}:handler(url)}))
}
test('Gmail filters To, skips CC, lookalikes and newly read messages, flags pagination',async t=>{
 simulate(t,url=>{
  if(url.endsWith('/profile'))return {emailAddress:'me@example.com'}
  if(url.includes('messages?')){
   assert.match(url,/labelIds=INBOX&labelIds=UNREAD/)
   return {messages:[1,2,3,4].map(id=>({id})),nextPageToken:'more'}
  }
  const id=Number(url.match(/messages\/(\d)/)[1])
  const value=['','"Doe, Jane" <other@example.com>, ME@example.com','notme@example.com','"me@example.com" <other@example.com>','me@example.com'][id]
  return {labelIds:id===4?['INBOX']:['INBOX','UNREAD'],internalDate:id,payload:{headers:[{name:'To',value},{name:'Cc',value:'me@example.com'}]}}
 })
 const result=await readMail(config('Personal'))
 assert.deepEqual(result.messages.map(m=>m.date),[1])
 assert.equal(result.partial,true)
})
test('Microsoft requests unread inbox and requires exact To membership',async t=>{
 simulate(t,url=>{
  if(url.includes('me?'))return {mail:'me@example.com'}
  assert.match(url,/inbox\/messages.*isRead%20eq%20false/)
  return {value:['ME@example.com','other@example.com'].map(address=>({subject:address,toRecipients:[{emailAddress:{address}}],ccRecipients:[{emailAddress:{address:'me@example.com'}}]}))}
 })
 const result=await readMail(config('Work'))
 assert.deepEqual(result.messages.map(m=>m.subject),['ME@example.com'])
})
test('Mail and sign-in require the dashboard login',async()=>{
 Object.assign(process.env,{DASHBOARD_USER:'test',DASHBOARD_PASSWORD:'test'})
 for(const path of ['home','mail','connect']){
  const res={setHeader(){},status(n){this.code=n;return this},end(){}}
  await require('../api/'+path)({headers:{}},res)
  assert.equal(res.code,401)
 }
})
test('OAuth only uses production redirect and rejects mismatched state',async()=>{
 Object.assign(process.env,{DASHBOARD_USER:'test',DASHBOARD_PASSWORD:'test',VERCEL_ENV:'production',VERCEL_PROJECT_PRODUCTION_URL:'example.com',MS_CLIENT_ID:'id',MS_CLIENT_SECRET:'secret'})
 const req={headers:{host:'example.com',authorization:'Basic '+Buffer.from('test:test').toString('base64')},query:{account:'Work'}}
 const res={setHeader(k,v){this[k]=v;return this},redirect(n,v){this.location=v},end(s){this.html=s}}
 const connect=require('../api/connect')
 await connect(req,res)
 const params=new URL(res.location).searchParams
 assert.equal(params.get('redirect_uri'),'https://example.com/api/connect')
 assert.equal(params.get('code_challenge_method'),'S256')
 req.headers.cookie=res['Set-Cookie'].split(';')[0]
 req.query={state:'wrong',code:'fake'}
 await connect(req,res)
 assert.match(res.html,/expired/)
})
