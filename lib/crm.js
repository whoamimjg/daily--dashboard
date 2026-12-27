class IrisError extends Error {}
function irisClient(){
  const key=process.env.IRIS_API_KEY?.trim()
  const base=process.env.IRIS_URL?.trim()
  if(!key||!base)throw new IrisError('Set IRIS_URL and IRIS_API_KEY in Vercel Production and redeploy.')
  let url
  try{url=new URL(base)}catch{}
  if(!url||url.protocol!=='https:'||url.username||url.password||!/^\/(api\/v1\/?)?$/.test(url.pathname))
    throw new IrisError('Check IRIS_URL. Use the HTTPS address of your IRIS site.')
  // Reserve a fresh deadline for volume even if status history times out.
  const approvals=AbortSignal.timeout(34000)
  let volume
  return async(path,params)=>{
    const phase=path.startsWith('merchants/')?(volume??=AbortSignal.timeout(18000)):approvals
    phase.throwIfAborted()
    const signal=AbortSignal.any([phase,AbortSignal.timeout(8500)])
    const response=await fetch(url.origin+'/api/v1/'+path+'?'+new URLSearchParams(params),{
      headers:{'X-API-KEY':key,Accept:'application/json'},redirect:'error',signal,cache:'no-store'})
    if([401,403].includes(response.status))throw new IrisError('IRIS denied access. Check the API key and reporting permissions.')
    if(response.status===429)throw new IrisError('IRIS request limit reached. Retry later.')
    if(path==='leads'&&[400,405,422].includes(response.status)){
      const body=await response.json().catch(()=>null)
      const fields=['date_filter','start_date','end_date','page','per_page'].filter(k=>body?.errors?.[k])
      const hint=fields.length?' Check '+fields.join(', ')+'.':response.status===405?' Verify that the key can list leads.':''
      const error=new IrisError('IRIS rejected GET /leads (HTTP '+response.status+').'+hint)
      error.queryRejected=true
      throw error
    }
    if(!response.ok)throw new IrisError('IRIS request failed (HTTP '+response.status+').')
    return response.json()
  }
}
async function pages(get,path,params={},defaultSize=false,cutoff){
  const rows=[]
  let issue='IRIS page limit reached.'
  let previous=Infinity,ordered=true
  for(let page=1;page<=50;page++){
    try{
      const body=await get(path,{...params,page,...(defaultSize?{}:{per_page:100})})
      const data=Array.isArray(body)?body:body.data
      if(!Array.isArray(data))throw new IrisError('Unexpected IRIS response. Check the API URL and permissions.')
      const meta=body.meta||{}
      if(meta.current_page && Number(meta.current_page)!==page){issue='IRIS returned an unexpected page.';break}
      if(cutoff){
        for(const row of data){
          const modified=Date.parse(row.modified)
          if(!Number.isFinite(modified)||modified>previous)ordered=false
          previous=modified
        }
      }
      rows.push(...data)
      const more=meta.last_page!=null?page<Number(meta.last_page):
        meta.total!=null?rows.length<Number(meta.total):
        body.links&&'next' in body.links?Boolean(body.links.next):data.length>=Number(meta.per_page||(defaultSize?1:100))
      if(!more||(cutoff&&ordered&&previous<cutoff&&rows.length>1))return {rows,partial:false}
      if(!data.length){issue="IRIS returned an empty page before the last page.";break}
    }catch(e){if(page===1)throw e
      issue=e instanceof IrisError?e.message:'IRIS stopped responding during pagination.'
      break}
  }
  return {rows,partial:true,issue}
}
function day(value){
  const str=String(value??'').trim()
  const us=/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(str)
  const iso=us?us[3]+'-'+us[1].padStart(2,'0')+'-'+us[2].padStart(2,'0'):str.split(/[T ]/)[0]
  if(!/^\d{4}-\d{2}-\d{2}$/.test(iso)||!Number.isFinite(Date.parse(iso)))return null
  return new Date(iso).toISOString().slice(0,10)===iso?iso:null
}
function cents(value){
  const raw=String(value).trim()
  if(!/^-?\$?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(raw))throw new Error()
  const amount=Math.round(Number(raw.replace(/[$,]/g,''))*100)
  if(!Number.isSafeInteger(amount))throw new Error()
  return amount
}
// Keep four requests moving without waiting for the slowest item in each group.
async function pooled(items,work){
  const results=[]
  let next=0
  async function worker(){
    while(next<items.length){
      const index=next++
      results[index]=await work(items[index])
    }
  }
  await Promise.all(Array.from({length:Math.min(4,items.length)},worker))
  return results
}
async function report(get,today,field,status=field?null:'MID - Active',timeZone='America/New_York'){
  const start=today.slice(0,8)+'01'
  // Modified is only a candidate filter. The lead approval date decides inclusion.
  // Pad the UTC range for local month boundaries. IRIS expects Y-m-dTH:i:sP.
  const from=Date.parse(start)-86400000
  const until=Date.parse(today)+2*86400000-1000
  const stamp=ms=>new Date(ms).toISOString().slice(0,19)+'+00:00'
  let leads
  try{
    leads=await pages(get,'leads',{date_filter:'modified',start_date:stamp(from),end_date:stamp(until)})
  }catch(error){
    if(!error.queryRejected)throw error
    // Some IRIS installations reject optional list parameters. Never change
    // the approval test or use a write method to recover from a rejected GET.
    try{
      leads=await pages(get,'leads',{sort_by:'modified',sort_dir:'desc'},false,from)
    }catch(sortError){
      if(!sortError.queryRejected)throw sortError
      leads=await pages(get,'leads',{},true)
    }
    leads.rows=leads.rows.filter(row=>{
      const modified=Date.parse(row.modified)
      return !Number.isFinite(modified)||modified>=from
    })
  }
  const {rows,partial}=leads
  const issues=new Map()
  function note(reason){issues.set(reason,(issues.get(reason)||0)+1)}
  if(partial)note(leads.issue)
  const validMid=mid=>mid!=null&&String(mid).trim()!=='0'&&/^[A-Za-z0-9_-]+$/.test(String(mid).trim())&&
    (typeof mid==='string'||Number.isSafeInteger(mid))
  const byMid=new Map()
  let missing=0,dated=0
  const normalize=s=>String(s).toLowerCase().replace(/[^a-z0-9]/g,'')
  const labels=field?[normalize(field)]:['approvaldate','dateapproved','approveddate','merchantapprovaldate']
  const matchesStatus=name=>normalize(name)===normalize(status)||
    (normalize(status)==='midactive'&&normalize(name)==='livemidactive')
  const statusName=value=>value?.name??value?.label??value
  const statusId=value=>/^[1-9]\d*$/.test(String(value))?String(value):null
  const active=row=>Boolean(status&&matchesStatus(statusName(row.status)??row.status_name))
  // Learn IDs only from exact named statuses in this account, never lead/activity IDs.
  const activeIds=new Set()
  for(const row of rows){
    if(!active(row))continue
    const id=statusId(row.status?.id??row.status_id??row.statusId)
    if(id)activeIds.add(id)
  }
  function transition(entry){
    const target=entry.new_status??entry.newStatus??entry.to_status??entry.toStatus
    const name=statusName(target)??entry.new_status_name??entry.newStatusName
    const id=statusId(entry.new_status_id??entry.newStatusId??entry.to_status_id??entry.toStatusId??target?.id??target)
    const named=typeof name==='string'&&name.trim()&&!statusId(name)
    const match=matchesStatus(name)||Boolean(id&&(activeIds.has(id)||id===status))
    const stamp=entry.changed_at??entry.changedAt
    return {match,known:match||named||Boolean(id&&activeIds.size),date:Date.parse(stamp)}
  }
  const candidates=rows.filter(row=>validMid(row.mid)||active(row))
    .sort((a,b)=>Number(active(b))-Number(active(a)))
  async function resolveMid(row){
    if(validMid(row.mid))return row.mid
    const lead=await get('leads/'+row.id,{})
    if(validMid(lead.general?.mid))return lead.general.mid
    const values=lead.details?.flatMap(tab=>tab.fields||[])
      .filter(f=>normalize(f.name)==='midnumber'&&validMid(f.value)).map(f=>String(f.value).trim())||[]
    return new Set(values).size===1?values[0]:null
  }
  const approvals=await pooled(candidates,async row=>{
    try{
      if(!/^\d+$/.test(row.id)){note('Lead ID missing');return null}
      if(status){
        const history=await pages(get,'leads/'+row.id+'/activity/status')
        if(history.partial){note('Incomplete status history');return null}
        const changes=history.rows.map(transition)
        const matches=changes.filter(change=>change.match)
        if(!matches.length){
          if(!changes.length&&active(row)){note('No status history returned for active leads');return null}
          if(changes.some(change=>!change.known)){
            const keys=Object.keys(history.rows[0]||{}).filter(k=>/^[a-z_]{1,32}$/i.test(k)).slice(0,10)
            note('Unrecognized status history fields: '+keys.join(', '))
            return null
          }
          if(active(row)){note('Active leads missing a matching status change');return null}
          return {empty:true}
        }
        const first=Math.min(...matches.map(change=>change.date))
        if(!Number.isFinite(first)){note('Activation timestamp missing or invalid');return null}
        if(changes.some(c=>!c.known&&(!Number.isFinite(c.date)||c.date<first))){
          note('Earlier status change could not be verified')
          return null
        }
        const approved=new Intl.DateTimeFormat('sv-SE',{timeZone,year:'numeric',month:'2-digit',day:'2-digit'}).format(first)
        if(approved>=start&&approved<=today&&!validMid(row.mid)){
          const mid=await resolveMid(row)
          if(!mid){note('Missing or ambiguous MID Number');return null}
          return {approved,row:{...row,mid}}
        }
        return {approved,row}
      }
      const lead=await get('leads/'+row.id,{})
      const fields=lead.details.flatMap(tab=>tab.fields||[])
      const match=fields.find(f=>labels.includes(normalize(f.name))||(field&&String(f.id)===field))
      if(!match)return null
      const value=String(match.value??'').trim()
      if(!value)return {empty:true}
      const approved=day(value)
      if(!approved)return null
      return {approved,row}
    }catch(e){
      note(e instanceof IrisError?e.message:e.name==='TimeoutError'?'IRIS time limit reached':'Could not read lead history')
      return null
    }
  })
  for(const item of approvals){
    if(!item){missing++;continue}
    dated++
    if(item.empty)continue
    const {approved,row}=item
    if(approved<start||approved>today)continue
    const mid=String(row.mid).trim()
    if(!/^[A-Za-z0-9_-]+$/.test(mid)||typeof row.mid==='number'&&!Number.isSafeInteger(row.mid)){missing++;continue}
    if(byMid.has(mid)&&byMid.get(mid).approved<=approved)continue
    byMid.set(mid,{name:row.name||'Unnamed merchant',ending:mid.slice(-4),approved,volume:null})
  }
  const diagnostics=[...issues].map(([reason,n])=>n>1?reason+' ('+n+')':reason)
  if(candidates.length&&!dated&&!status)throw new IrisError('Lead approvals unavailable. '+(diagnostics.join(' · ')||'Check IRIS lead status history access.'))
  const entries=[...byMid]
  await pooled(entries,async ([mid,m])=>{
    try{
      const batches=await pages(get,'merchants/'+mid+'/transactions',{start_date:start,end_date:today})
      if(batches.partial)throw new IrisError(batches.issue||'Incomplete batch history.')
      let total=0
      for(const batch of batches.rows){
        const date=day(batch.date)
        if(!date)throw new IrisError('Missing or invalid batch date.')
        if(date>=start&&date<=today)total+=cents(batch.amount)
      }
      if(!Number.isSafeInteger(total))throw new IrisError('Invalid batch total.')
      m.volume=total
    }catch(e){
      m.volumeError=e instanceof IrisError?e.message:e.name==='TimeoutError'?
        'Batch request timed out.':'Could not read batch amounts.'
    }
  })
  const merchants=[...byMid.values()].sort((a,b)=>b.approved.localeCompare(a.approved)||a.name.localeCompare(b.name))
  const known=merchants.filter(m=>m.volume!==null)
  const incomplete=partial||missing>0
  const volume=known.length||(!merchants.length&&!incomplete)?known.reduce((sum,m)=>sum+m.volume,0):null
  return {start,today,merchants,volume,incomplete,missing,diagnostics,checked:dated,candidates:candidates.length,unavailable:merchants.length-known.length}
}
module.exports={irisClient,report,IrisError}
