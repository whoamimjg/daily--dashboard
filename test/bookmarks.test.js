const test=require('node:test')
const assert=require('node:assert/strict')
const bookmarks=require('../api/bookmarks')
const auth=require('../lib/auth')
const names=['RevitPay','Self Hosted','Super C Websites','Point of Sale Systems','Microsoft','Developer','Banks/Gateways','Main']
Object.assign(process.env,{DASHBOARD_USER:'demo',DASHBOARD_PASSWORD:'test',LINKWARDEN_URL:'https://links.example',LINKWARDEN_TOKEN:'private'})
async function run(cookie=auth.issue('example.com').split(';')[0]){
 const res={setHeader(){},status(n){this.code=n;return this},end(){},json(data){this.data=data}}
 await bookmarks({method:'GET',headers:{host:'example.com',cookie}},res)
 return res
}
test('private bookmarks require a session',async()=>{
 assert.equal((await run('')).code,401)
})
test('only selected collections, in order, with verified paginated links',async t=>{
 const calls=[]
 t.mock.method(global,'fetch',async input=>{
   const url=new URL(input)
   const id=Number(url.searchParams.get('collectionId'))
   const cursor=url.searchParams.get('cursor')
   if(id)calls.push(id)
   const response=!id?[{name:'Main Archive',id:40},{name:'Excluded',parentId:1,id:41},...names.map((name,i)=>({id:i+1,name:name.toUpperCase()})).reverse()]:
     cursor==='3'?[]:cursor?[{id:3,collectionId:id,url:'https://example.com/next'}]:
     [{id:1,collection:{id},url:'https://example.com'},{id:9,collectionId:41,url:'https://excluded.example'},{id:2,collectionId:id,url:'javascript:alert(1)'}]
   return {ok:true,json:async()=>({response})}
 })
 const {data}=await run()
 assert.deepEqual(data.groups.map(g=>g.name),names)
 assert.equal(data.groups.every(g=>g.links.length===2),true)
 assert.ok(calls.every(id=>id<=8))
 assert.doesNotMatch(JSON.stringify(data),/excluded|private|javascript/i)
})
test('missing and ambiguous collections do not fall back to other groups',async t=>{
 const mock=t.mock.method(global,'fetch',async()=>({ok:true,json:async()=>({response:[{name:'Main',id:4},{name:'main',id:7}]})}))
 const {data}=await run()
 assert.equal(mock.mock.callCount(),1)
 assert.equal(data.groups[0].error,'Collection not found')
 assert.equal(data.groups.at(-1).error,'Duplicate collection name')
})
