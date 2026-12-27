const test=require('node:test')
const assert=require('node:assert/strict')
const {network,siteRow}=require('../lib/network')
const now=Date.parse('2026-12-27T16:00:00Z')
const site={hostId:'console',siteId:'one',meta:{desc:'Home'},statistics:{percentages:{wanUptime:99.98}}}
const period=(age,uptime=100)=>({metricTime:new Date(now-age*60000).toISOString(),data:{wan:{uptime,download_kbps:940000,upload_kbps:850000,avgLatency:12}}})
test('latest UniFi interval, units and named outages',()=>{
 const row=siteRow(site,[],{periods:[period(5),period(10,0)]},now)
 assert.deepEqual([row.name,row.down,row.up,row.latency,row.uptime,row.outage],['Home',940,850,12,99.98,false])
 const down=siteRow(site,[],{periods:[period(5,0)]},now)
 assert.equal(down.outage,true)
 assert.equal(down.down,null)
})
test('stale samples do not indicate current outage or zero speeds',()=>{
 const row=siteRow(site,[],{periods:[period(60,0)]},now)
 assert.equal(row.stale,true)
 assert.equal(row.outage,false)
 assert.equal(row.up,null)
})
test('pagination, duplicate accounts and site-specific metrics on a shared console',async t=>{
 t.mock.method(global,'fetch',async url=>{
  let data=[],nextToken
  if(url.pathname.endsWith('/sites')){
   if(!url.searchParams.has('nextToken')){data=[site];nextToken='second'}
   else data=[{...site,siteId:'two',meta:{desc:'Work'}}]
  }
  if(url.pathname.includes('isp-metrics'))data=[{...site,siteId:'two',periods:[period(3,0)]}]
  return {ok:true,json:async()=>({data,nextToken})}
 })
 const result=await network([['Home','first'],['Work','second']],now)
 assert.equal(result.sites.length,2)
 assert.equal(result.sites[0].name,'Work')
 assert.equal(result.sites[0].outage,true)
 assert.equal(result.sites[1].outage,false)
 assert.equal(result.sites[1].down,null)
})
test('account failure preserves visible sites without exposing credentials',async t=>{
 t.mock.method(global,'fetch',async(url,options)=>options.headers['X-API-Key']==='private'?
   {ok:false,status:403}:{ok:true,json:async()=>({data:url.pathname.endsWith('/sites')?[site]:[]})})
 const result=await network([['Home','ok'],['Work','private']],now)
 assert.equal(result.sites.length,1)
 assert.match(result.issues.join(' '),/Work sites/)
 assert.doesNotMatch(JSON.stringify(result),/private/)
})
test('network endpoint requires dashboard login',async()=>{
 Object.assign(process.env,{DASHBOARD_USER:'test',DASHBOARD_PASSWORD:'test'})
 const res={setHeader(){},status(n){this.code=n;return this},end(){}}
 await require('../api/network')({headers:{}},res)
 assert.equal(res.code,401)
})
