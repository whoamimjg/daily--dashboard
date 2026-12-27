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
 for(const path of ['mail','connect']){
  const res={setHeader(){},status(n){this.code=n;return this},end(){}}
  await require('../api/'+path)({headers:{}},res)
  assert.equal(res.code,401)
 }
})
test('OAuth only uses production redirect and rejects mismatched state',async()=>{
 Object.assign(process.env,{DASHBOARD_USER:'test',DASHBOARD_PASSWORD:'test',VERCEL_ENV:'production',VERCEL_PROJECT_PRODUCTION_URL:'example.com',MS_CLIENT_ID:'id',MS_CLIENT_SECRET:'secret'})
 const req={method:'GET',headers:{host:'example.com',cookie:require('../lib/auth').issue('example.com').split(';')[0]},query:{account:'Work'}}
 const res={setHeader(k,v){this[k]=v;return this},redirect(n,v){this.location=v},end(s){this.html=s}}
 const connect=require('../api/connect')
 await connect(req,res)
 const params=new URL(res.location).searchParams
 assert.equal(params.get('redirect_uri'),'https://example.com/api/connect')
 assert.equal(params.get('code_challenge_method'),'S256')
 req.headers.cookie+='; '+res['Set-Cookie'].split(';')[0]
 req.query={state:'wrong',code:'fake'}
 await connect(req,res)
 assert.match(res.html,/expired/)
})

test('Gmail errors identify the setup step without returning provider details',async t=>{
 Object.assign(process.env,{DASHBOARD_USER:'test',DASHBOARD_PASSWORD:'test',GOOGLE_CLIENT_ID:'id',GOOGLE_CLIENT_SECRET:'secret',GOOGLE_REFRESH_TOKEN:' token\n'})
 const req={method:'GET',headers:{host:'example.com',cookie:require('../lib/auth').issue('example.com').split(';')[0]},query:{account:'Personal'}}
 const res={setHeader(){},status(n){this.code=n;return this},json(data){this.data=data}}
 const mail=require('../api/mail')
 for(const [error,match] of [
  ['invalid_grant',/refresh token/],
  ['invalid_client',/OAuth client/],
  [{details:[{reason:'SERVICE_DISABLED'}]},/Enable the Gmail API/],
  [{errors:[{reason:'insufficientPermissions'}]},/Missing Gmail permission/]
 ]){
  const mock=t.mock.method(global,'fetch',async (url,options)=>{
   if(url.endsWith('/token')){
    assert.equal(options.body.get('refresh_token'),'token')
    if(typeof error==='object')return {ok:true,json:()=>({access_token:'test'})}
   }
   return {ok:false,status:typeof error==='object'?403:400,json:()=>({error,error_description:'private details'})}
  })
  await mail(req,res)
  assert.equal(res.code,502)
  assert.match(res.data.error,match)
  assert.doesNotMatch(res.data.error,/private details/)
  mock.mock.restore()
 }
})

test('Gmail setup identifies only the Google-reported project number',async t=>{
 const {MailError}=require('../lib/mail')
 for(const consumer of ['projects/123456789','projects/123?private']){
  simulateFailure(consumer)
  await assert.rejects(readMail(config('Personal')),err=>{
   assert.ok(err instanceof MailError && err.gmailSetup)
   assert.equal(err.project,consumer.endsWith('9')?'123456789':undefined)
   assert.doesNotMatch(err.message,/private/)
   return true
  })
  t.mock.restoreAll()
 }
 function simulateFailure(consumer){
  t.mock.method(global,'fetch',async url=>url.endsWith('/token')
   ? {ok:true,json:()=>({access_token:'test'})}
   : {ok:false,status:403,json:()=>({error:{details:[{reason:'SERVICE_DISABLED',metadata:{consumer}}]}})})
 }
})

for(const account of ['Work','Personal']){
 test(account+' opens provider links and only moves a listed unread message',async t=>{
  const actions=[]
  const work=account==='Work'
  const email='me@example.com'
  t.mock.method(global,'fetch',async (url,options)=>{
   let data
   if(url.endsWith('/token'))data={access_token:'sample'}
   else if(options.method==='POST'){actions.push([url,options.body]);data={}}
   else if(url.includes('me?'))data={mail:email}
   else if(url.endsWith('/profile'))data={emailAddress:email}
   else if(work)data={value:[{id:'abc',webLink:'https://outlook.office.com/mail/abc',toRecipients:[{emailAddress:{address:email}}]}]}
   else if(url.includes('messages?'))data={messages:[{id:'abc'}]}
   else data={id:'abc',threadId:'xyz',labelIds:url.includes('/other?')?[]:['INBOX','UNREAD'],payload:{headers:[{name:'To',value:email}]}}
   return {ok:true,json:()=>data}
  })
  const c=config(account)
  const result=await readMail(c)
  assert.equal(result.messages[0].link,work?'https://outlook.office.com/mail/abc':'https://mail.google.com/mail/u/?authuser=me%40example.com#all/xyz')
  await assert.rejects(readMail(c,'other'),/no longer listed/)
  assert.equal(actions.length,0)
  assert.deepEqual(await readMail(c,'abc'),{moved:true})
  assert.deepEqual(actions,work?
   [['https://graph.microsoft.com/v1.0/me/messages/abc/move','{"destinationId":"deleteditems"}']]:
   [['https://gmail.googleapis.com/gmail/v1/users/me/messages/abc/trash',undefined]])
 })
}
test('Mail rejects cross-origin moves',async()=>{
 Object.assign(process.env,{DASHBOARD_USER:'test',DASHBOARD_PASSWORD:'test'})
 const headers={cookie:require('../lib/auth').issue('example.com').split(';')[0],host:'example.com',origin:'https://other.example.com','content-type':'application/json','x-mail-action':'trash'}
 const res={setHeader(){},status(n){this.code=n;return this},end(){}}
 await require('../api/mail')({method:'POST',headers,query:{account:'Work'},body:{id:'abc'}},res)
 assert.equal(res.code,403)
})

test('four Gmail moves read only four selected messages, never list the inbox',async t=>{
 const calls=[]
 t.mock.method(global,'fetch',async url=>{
  const path=new URL(url).pathname
  calls.push(path)
  const id=path.split('/').at(-1)
  return {ok:true,json:async()=>path.endsWith('/token')?{access_token:'sample'}:
    path.endsWith('/profile')?{emailAddress:'me@example.com'}:
    {id,labelIds:['INBOX','UNREAD'],payload:{headers:[{name:'To',value:'me@example.com'}]}}}
 })
 for(const id of ['a','b','c','d'])assert.ok((await readMail(config('Personal'),id)).moved)
 assert.equal(calls.filter(p=>p.endsWith('/messages')).length,0)
 assert.equal(calls.filter(p=>p.endsWith('/trash')).length,4)
 assert.equal(calls.filter(p=>p.match(/messages\/[a-d]$/)).length,4)
})
test('Gmail quota on trash honors retry timing and never repeats the move',async t=>{
 let moves=0
 t.mock.method(global,'fetch',async url=>{
  if(url.endsWith('/trash')){
   moves++
   return new Response(JSON.stringify({error:{errors:[{reason:'userRateLimitExceeded'}]}}),{status:403,headers:{'Retry-After':'120'}})
  }
  return {ok:true,json:async()=>url.endsWith('/token')?{access_token:'sample'}:
    url.endsWith('/profile')?{emailAddress:'me@example.com'}:
    {id:'abc',labelIds:['INBOX','UNREAD'],payload:{headers:[{name:'To',value:'me@example.com'}]}}}
 })
 await assert.rejects(readMail(config('Personal'),'abc'),e=>e.retryAfter===120)
 assert.equal(moves,1)
})
