const test=require('node:test')
const assert=require('node:assert/strict')
const {report}=require('../lib/crm')
const today='2026-12-27'
const detail=value=>({details:[{fields:[{name:'Approval Date',value}]}]})
test('lead approval selects MIDs once and sums current-month batches in cents',async()=>{
 const dates=['2026-11-30','12/01/2026','2026-12-02','2026-12-28','2026-12-27','2026-12-10']
 const calls=[]
 const result=await report(async(path,q)=>{
  if(path==='leads')return {data:dates.map((_,i)=>({id:i+1,mid:['001','002','002','003','004','005'][i],opened:today,first_batch:today}))}
  if(path.startsWith('leads/'))return detail(dates[Number(path.split('/')[1])-1])
  calls.push(path)
  if(path.includes('/004/'))return {data:[]}
  if(path.includes('/005/'))throw new Error()
  assert.equal(q.start_date,'2026-12-01')
  return {data:q.page===1?[{date:today,amount:'$1,234.56',transactions:[{amount:'1234.56'}]}]:
   [{date:today,amount:'-0.06'},{date:'2026-11-30',amount:'100'}],meta:{last_page:2}}
 },today,'Approval Date')
 assert.equal(result.volume,123450)
 assert.equal(result.unavailable,1)
 assert.equal(result.merchants.length,3)
 assert.equal(result.merchants.find(m=>m.ending==='004').volume,0)
 assert.equal(result.merchants.find(m=>m.ending==='005').volume,null)
 assert.equal(calls.length,4)
 assert.ok(!calls.some(p=>/00[13]/.test(p)))
})
test('no fallback to opened or first batch',async()=>{
 await assert.rejects(report(async path=>path==='leads'?{data:[{id:1,mid:'1',opened:today,first_batch:today}]}:{details:[]},today,'Approval Date'),/approvals unavailable/)
})
test('missing approval or unreadable batch never silently becomes zero',async()=>{
 const result=await report(async path=>{
  if(path==='leads')return {data:[{id:1,mid:'a'},{id:2,mid:'b'}]}
  if(path==='leads/1')return detail(today)
  if(path==='leads/2')return {details:[]}
  return {data:[{date:today,amount:'unknown'}]}
 },today,'Approval Date')
 assert.equal(result.volume,null)
 assert.equal(result.incomplete,true)
 assert.equal(result.missing,1)
})
test('CRM requires login',async()=>{
 Object.assign(process.env,{DASHBOARD_USER:'test',DASHBOARD_PASSWORD:'test'})
 const res={setHeader(){},status(n){this.code=n;return this},end(){}}
 await require('../api/crm')({headers:{}},res)
 assert.equal(res.code,401)
})
test('status mode uses first approval in local time and ignores subsequent reapproval',async()=>{
 const result=await report(async path=>{
  if(path==='leads')return {data:[{id:1,mid:'a'},{id:2,mid:'b'}]}
  if(path.endsWith('/status'))return {data:[{new_status:'Approved',changed_at:'2026-12-22T16:30:00Z'},
    {new_status:'Approved',changed_at:path.includes('/1/')?'2026-12-01T02:00:00Z':'2026-12-02T02:00:00Z'}]}
  return {data:[]}
 },today,null,'Approved')
 assert.deepEqual(result.merchants.map(m=>m.ending),['b'])
 assert.equal(result.merchants[0].approved,'2026-12-01')
})
test('RevitPay counts first LIVE / MID - Active transitions, not generic approvals or reactivations',async()=>{
 const result=await report(async path=>{
  if(path==='leads')return {data:[1,2,3,4,5].map(id=>({id,mid:String(id),status:{name:id===5?'MID - Active':'Other'}}))}
  if(path.endsWith('/status')){
   const id=Number(path.split('/')[1])
   const data=[{new_status:['','MID - Active','LIVE / MID - Active','Approved','MID - Active','Other'][id],changed_at:'2026-12-05T12:00:00Z'}]
   if(id===4)data.push({new_status:'MID - Active',changed_at:'2026-11-02T12:00:00Z'})
   return {data}
  }
  return {data:[{date:today,amount:'10.01'}]}
 },today)
 assert.deepEqual(result.merchants.map(m=>m.ending),['1','2'])
 assert.equal(result.volume,2002)
 assert.equal(result.missing,1)
})
test('IRIS 405 retries with pagination only and still checks first activation',async t=>{
 const {irisClient}=require('../lib/crm')
 Object.assign(process.env,{IRIS_URL:'https://example.com',IRIS_API_KEY:'test'})
 const calls=[]
 t.mock.method(global,'fetch',async input=>{
  const url=new URL(input)
  calls.push(url)
  if(url.searchParams.has('date_filter')||url.searchParams.has('sort_by'))return {status:405,ok:false,json:async()=>({message:'private'})}
  const data=url.pathname.endsWith('/leads')?
    [{mid:'old',id:1,modified:'2026-10-01'},{mid:'new',id:2,modified:today}]:
    url.pathname.endsWith('/status')?[{new_status:'MID - Active',changed_at:'2026-12-12T12:00:00Z'}]:
    [{date:today,amount:'11.99'}]
  return {ok:true,status:200,json:()=>({data,meta:{last_page:1}})}
 })
 const result=await report(irisClient(),today)
 assert.equal(calls[0].searchParams.get('start_date'),'2026-11-30T00:00:00+00:00')
 assert.equal(calls[0].searchParams.get('end_date'),'2026-12-28T23:59:59+00:00')
 assert.equal(calls[1].searchParams.get('sort_dir'),'desc')
 assert.equal(calls[2].search,'?page=1')
 assert.equal(calls.length,5)
 assert.equal(result.volume,1199)
 assert.equal(result.merchants[0].ending,'new')
})
test('IRIS access errors do not trigger an unfiltered request',async t=>{
 const {irisClient}=require('../lib/crm')
 Object.assign(process.env,{IRIS_URL:'https://example.com',IRIS_API_KEY:'test'})
 const mock=t.mock.method(global,'fetch',async()=>({ok:false,status:403}))
 await assert.rejects(report(irisClient(),today),/denied access/)
 assert.equal(mock.mock.callCount(),1)
})
test('recent-first fallback recovers missing active MID and stops before old pages',async()=>{
 const result=await report(async(path,q)=>{
  if(q.date_filter)throw Object.assign(new Error(),{queryRejected:true})
  if(path==='leads'){
   assert.equal(q.page,1)
   return {meta:{last_page:90},data:[{id:1,status:{name:'MID - Active'},modified:today},{id:2,modified:'2025-01-01'}]}
  }
  if(path.endsWith('/status'))return {data:[{new_status:'MID - Active',changed_at:'2026-12-09T12:00:00Z'}]}
  if(path==='leads/1')return {details:[{fields:[{name:'MID Number',value:'00123'}]}]}
  assert.equal(path,'merchants/00123/transactions')
  return {data:[{date:today,amount:'13.37'}]}
 },today)
 assert.equal(result.volume,1337)
 assert.equal(result.incomplete,false)
})
test('interrupted lead list cannot imply zero merchants or zero volume',async()=>{
 const result=await report(async(path,q)=>{
  if(q.page===1)return {meta:{last_page:2},data:[{id:1}]}
  throw new Error('private')
 },today)
 assert.equal(result.incomplete,true)
 assert.equal(result.volume,null)
 assert.match(result.diagnostics[0],/pagination/)
})
test('IRIS resolves numeric and nested status changes using named statuses across leads',async()=>{
 const result=await report(async path=>{
  if(path==='leads')return {data:[
   {id:1,mid:'A',status:{name:'MID - Active',id:123}},
   {id:2,mid:'B',status:{name:'Other',id:456}},
   {id:3,mid:'C',status:{name:'Other',id:456}}]}
  if(path.endsWith('/status')){
   const id=Number(path.split('/')[1])
   const entry=[null,{new_status_id:'123'},{newStatus:{id:123}},{new_status:456,old_status_id:123}][id]
   return {data:[{...entry,changed_at:'2026-12-04T10:00:00Z'}]}
  }
  return {data:[{date:today,amount:'10'}]}
 },today)
 assert.deepEqual(result.merchants.map(m=>m.ending),['A','B'])
 assert.equal(result.volume,2000)
 assert.equal(result.incomplete,false)
})
test('IRIS distinguishes missing history from unexpected response fields without revealing values',async()=>{
 const result=await report(async path=>{
  if(path==='leads')return {data:[1,2,3].map(id=>({id,mid:String(id),status:{name:'MID - Active'}}))}
  if(path==='leads/1/activity/status')return {data:[]}
  if(path==='leads/2/activity/status')return {data:[{other_field:'private'}]}
  if(path.endsWith('/status'))return {data:[{new_status:'MID - Active',changed_at:'2026-11-20T12:00:00Z'}]}
 },today)
 assert.equal(result.missing,2)
 assert.match(result.diagnostics.join(' '),/No status history/)
 assert.match(result.diagnostics.join(' '),/other_field/)
 assert.doesNotMatch(JSON.stringify(result),/private/)
})
test('approval timeout does not cancel volume for verified merchants',async t=>{
 const {irisClient}=require('../lib/crm')
 Object.assign(process.env,{IRIS_URL:'https://example.com',IRIS_API_KEY:'test'})
 const deadlines=[]
 t.mock.method(AbortSignal,'timeout',()=>{
   const controller=new AbortController()
   deadlines.push(controller)
   return controller.signal
 })
 t.mock.method(global,'fetch',async(input,{signal})=>{
   signal.throwIfAborted()
   const path=new URL(input).pathname
   if(path.endsWith('/2/activity/status')){
     deadlines[0].abort(new DOMException('expired','TimeoutError'))
     signal.throwIfAborted()
   }
   const data=path.endsWith('/leads')?[{id:1,mid:'123'},{id:2,mid:'456'}]:
    path.endsWith('/status')?[{new_status:'MID - Active',changed_at:'2026-12-12T12:00:00Z'}]:
    [{date:today,amount:'123.45'}]
   return {ok:true,status:200,json:async()=>({data})}
 })
 const result=await report(irisClient(),today)
 assert.equal(result.missing,1)
 assert.equal(result.incomplete,true)
 assert.equal(result.volume,12345)
 assert.equal(result.unavailable,0)
})
test('failed volume requests leave verified totals intact and do not expose raw errors',async()=>{
 const result=await report(async path=>{
   if(path==='leads')return {data:[{id:1,mid:'A'},{id:2,mid:'B'}]}
   if(path.endsWith('/status'))return {data:[{new_status:'MID - Active',changed_at:'2026-12-10T12:00:00Z'}]}
   if(path.includes('/A/'))throw new DOMException('private','TimeoutError')
   return {data:[{date:today,amount:'12.34'}]}
 },today)
 assert.equal(result.volume,1234)
 assert.equal(result.unavailable,1)
 assert.match(result.merchants.find(m=>m.volume===null).volumeError,/timed out/)
 assert.doesNotMatch(JSON.stringify(result),/private/)
})
