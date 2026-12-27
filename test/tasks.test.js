const test=require('node:test')
const assert=require('node:assert/strict')
const {selectTasks,readTasks}=require('../lib/tasks')
const tasks=require('../api/tasks')
const zone='America/New_York'
const task={id:'abc',projectId:'p',title:'Test',status:0,dueDate:'2020-01-01'}
const projects=[{id:'p',name:'Home'}]
test('local date, due date precedence, all day, completed and future filtering',()=>{
 const rows=[task,
  {...task,id:'b',dueDate:'2026-03-09T02:00:00+0000'},
  {...task,id:'c',dueDate:'2026-03-09T05:00:00+0000',startDate:'2020-01-01'},
  {...task,id:'d',dueDate:'2026-03-08T00:00:00+0000',timeZone:'UTC',isAllDay:true},
  {...task,id:'e',dueDate:null,startDate:'2026-03-08'},
  {...task,id:'f',status:2},{...task,id:'g',status:-1},{...task,id:'h',dueDate:null}]
 const result=selectTasks(rows,projects,zone,new Date('2026-03-08T16:00:00Z'))
 assert.deepEqual(result.tasks.map(t=>[t.id,t.overdue]),[['abc',true],['d',false],['e',false],['b',false]])
 assert.equal(result.partial,false)
})
test('fallback flags missing coverage',async()=>{
 const result=await readTasks(async path=>{
  if(path==='/task/filter')throw new Error()
  return path==='/project'?projects:{tasks:[task]}
 },zone)
 assert.equal(result.partial,true)
 assert.equal(result.tasks[0].project,'Home')
})
Object.assign(process.env,{DASHBOARD_USER:'test',DASHBOARD_PASSWORD:'test',TICKTICK_TOKEN:'test',VERCEL_ENV:'production',VERCEL_PROJECT_PRODUCTION_URL:'example.com',TICKTICK_CLIENT_ID:'id',TICKTICK_CLIENT_SECRET:'secret'})
const headers={host:'example.com',cookie:require('../lib/auth').issue('example.com').split(';')[0],origin:'https://example.com','content-type':'application/json','x-task-action':'complete'}
function response(){return {setHeader(k,v){this[k]=v;return this},status(n){this.code=n;return this},end(s){this.html=s},json(data){this.data=data},redirect(n,url){this.url=url}}}
test('login, origin and current membership required before completing a task',async t=>{
 const writes=[]
 t.mock.method(global,'fetch',async (url,options)=>{
  if(url.endsWith('/complete'))writes.push([url,options.method])
  return {ok:true,json:()=>url.endsWith('/project')?projects:[task]}
 })
 const req={method:'POST',headers,query:{zone},body:task}
 const res=response()
 await tasks({...req,headers:{}},res)
 assert.equal(res.code,401)
 await tasks({...req,headers:{...headers,origin:'https://other.example'}},res)
 assert.equal(res.code,403)
 await tasks({...req,body:{...task,id:'missing'}},res)
 assert.equal(res.code,409)
 assert.deepEqual(writes,[])
 await tasks(req,res)
 assert.deepEqual(writes,[['https://api.ticktick.com/open/v1/project/p/task/abc/complete','POST']])
 assert.equal(res.data.completed,true)
})
test('TickTick production callback uses a separate access token and checks state',async t=>{
 const connect=require('../api/connect')
 const res=response()
 await connect({headers,query:{account:'TickTick'}},res)
 const url=new URL(res.url)
 assert.equal(url.searchParams.get('redirect_uri'),'https://example.com/api/connect')
 assert.equal(url.searchParams.get('scope'),'tasks:read tasks:write')
 const callback={headers:{...headers,cookie:headers.cookie+'; '+res['Set-Cookie'].split(';')[0]},query:{state:'wrong',code:'test'}}
 await connect(callback,res)
 assert.match(res.html,/expired/)
 callback.query.state=url.searchParams.get('state')
 t.mock.method(global,'fetch',async url=>({ok:url==='https://ticktick.com/oauth/token',json:()=>({access_token:'example'})}))
 await connect(callback,res)
 assert.match(res.html,/TICKTICK_TOKEN/)
})
