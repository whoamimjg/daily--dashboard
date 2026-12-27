const numeric=value=>Number.isFinite(value)&&value>=0?value:null
const percent=value=>numeric(value)!==null&&value<=100?value:null
const speed=value=>numeric(value)===null?null:value/1000
const mac=value=>String(value||'').replace(/[:-]/g,'').toLowerCase()
class UnifiError extends Error {}

async function collect(key,path,signal){
  const rows=[]
  const seen=new Set()
  let nextToken
  do{
    const url=new URL('https://api.ui.com/v1/'+path)
    if(nextToken)url.searchParams.set('nextToken',nextToken)
    try{
      const response=await fetch(url,{headers:{'X-API-Key':key,Accept:'application/json'},signal,redirect:'error',cache:'no-store'})
      if([401,403].includes(response.status))throw new UnifiError('Check Site Manager read access and API key')
      if(response.status===429)throw new UnifiError('UniFi request limit reached')
      if(!response.ok)throw new UnifiError('UniFi HTTP '+response.status)
      const body=await response.json()
      if(!Array.isArray(body.data))throw new Error()
      rows.push(...body.data)
      nextToken=body.nextToken
      if(nextToken&&(seen.has(nextToken)||seen.size>=99))throw new UnifiError('Incomplete pages')
      seen.add(nextToken)
    }catch(e){
      return {rows,issue:e instanceof UnifiError?e.message:'Data unavailable'}
    }
  }while(nextToken)
  return {rows}
}
function siteRow(site,devices,metric,now){
  const meta=site.meta||{}
  const group=devices.find(g=>g.hostId===site.hostId)
  const gateway=group?.devices?.find(d=>meta.gatewayMac&&mac(d.mac)===mac(meta.gatewayMac))
  const title=meta.desc||meta.name
  const name=title&&title.toLowerCase()!=='default'?title:
    gateway?.name||group?.hostName||'Site '+String(site.siteId).slice(-6)
  const period=(metric?.periods||[]).filter(p=>p.data?.wan&&Number.isFinite(Date.parse(p.metricTime)))
    .sort((a,b)=>Date.parse(b.metricTime)-Date.parse(a.metricTime))[0]
  const age=now-Date.parse(period?.metricTime)
  const fresh=age>=-300000&&age<=20*60000
  const wan=fresh?period.data.wan:{}
  const counts=site.statistics?.counts
  const gatewayDown=counts?.gatewayDevice>0&&counts.offlineGatewayDevice===counts.gatewayDevice
  const outage=gatewayDown||percent(wan.uptime)===0
  return {name,uptime:percent(site.statistics?.percentages?.wanUptime),
    outage,stale:Boolean(period&&!fresh),sample:period?.metricTime||null,
    down:outage?null:speed(wan.download_kbps),up:outage?null:speed(wan.upload_kbps),
    latency:outage?null:numeric(wan.avgLatency)}
}
async function network(keys,now=Date.now()){
  const unique=new Map()
  const issues=[]
  const signal=AbortSignal.timeout(16000)
  const feeds=await Promise.all(keys.map(async ([label,key])=>{
    const [sites,devices,metrics]=await Promise.all(['sites','devices','isp-metrics/5m?duration=24h'].map(path=>collect(key,path,signal)))
    for(const [kind,result] of [['sites',sites],['device names',devices],['speeds',metrics]]){
      if(result.issue)issues.push(label+' '+kind+' · '+result.issue)
    }
    return {sites,devices,metrics}
  }))
  for(const {sites,devices,metrics} of feeds){
    for(const site of sites.rows){
      if(!site.siteId||!site.hostId){issues.push('Site identifier missing');continue}
      const id=site.hostId+'/'+site.siteId
      const metric=metrics.rows.find(m=>m.siteId===site.siteId&&m.hostId===site.hostId)
      const row=siteRow(site,devices.rows,metric,now)
      const prev=unique.get(id)
      if(!prev||Date.parse(row.sample)>(Date.parse(prev.sample)||0))unique.set(id,row)
    }
  }
  return {sites:[...unique.values()].sort((a,b)=>Number(b.outage)-Number(a.outage)||a.name.localeCompare(b.name)),issues:[...new Set(issues)]}
}
module.exports={network,siteRow}
