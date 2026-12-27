const root='https://api.ticktick.com/open/v1'
const validId=value=>typeof value==='string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value)
class TaskError extends Error {}

function tickConfig(){
  return {
    client_id:process.env.TICKTICK_CLIENT_ID?.trim(),
    client_secret:process.env.TICKTICK_CLIENT_SECRET?.trim(),
    authorize:'https://ticktick.com/oauth/authorize',
    scope:'tasks:read tasks:write'
  }
}
async function authorizeTasks(c,code,redirect_uri){
  const credentials=Buffer.from(c.client_id+':'+c.client_secret).toString('base64')
  const response=await fetch('https://ticktick.com/oauth/token',{
    method:'POST',redirect:'error',signal:AbortSignal.timeout(10000),
    headers:{Authorization:'Basic '+credentials},
    body:new URLSearchParams({grant_type:'authorization_code',code,redirect_uri,scope:c.scope})
  })
  if(!response.ok)throw new Error()
  return (await response.json()).access_token
}

function taskClient(token){
  const signal=AbortSignal.timeout(18000)
  return async (path,body)=>{
    const response=await fetch(root+path,{
      signal,redirect:'error',method:body?'POST':'GET',
      headers:{Authorization:'Bearer '+token,...(body?{'Content-Type':'application/json'}:{})},
      body:body?JSON.stringify(body):undefined
    })
    if([401,403].includes(response.status))throw new TaskError('TickTick access denied. Reconnect and update TICKTICK_TOKEN.')
    if(response.status===429)throw new TaskError('TickTick request limit reached. Try again later.')
    if(!response.ok)throw new Error()
    if(path.endsWith('/complete'))return
    return response.json()
  }
}
function dateInZone(date,zone){
  return new Intl.DateTimeFormat('sv-SE',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'}).format(date)
}
function selectTasks(items,projects,zone,now=new Date()){
  const today=dateInZone(now,zone)
  const names=new Map(projects.map(p=>[p.id,p.name]))
  const rows=new Map()
  let partial=false
  for(const item of items){
    if(item.status!==0 || item.kind==='NOTE')continue
    const raw=item.dueDate||item.startDate
    if(!raw)continue
    if(!validId(item.id)||!validId(item.projectId)){partial=true;continue}
    try{
      const date=new Date(raw)
      const allDay=item.isAllDay||raw.length===10
      const day=raw.length===10?raw:dateInZone(date,allDay&&item.timeZone?item.timeZone:zone)
      if(day>today)continue
      rows.set(item.id,{id:item.id,projectId:item.projectId,title:item.title||'Untitled task',
        project:names.get(item.projectId)||(item.projectId.startsWith('inbox')?'Inbox':'TickTick'),
        day,time:allDay?null:date.getTime(),overdue:day<today})
    }catch{partial=true}
  }
  const tasks=[...rows.values()].sort((a,b)=>a.day.localeCompare(b.day)||(a.time||0)-(b.time||0)||a.title.localeCompare(b.title))
  return {tasks,partial}
}
async function readTasks(client,zone){
  const [projects,filtered]=await Promise.allSettled([client('/project'),client('/task/filter',{status:[0]})])
  if(Array.isArray(filtered.value)){
    const result=selectTasks(filtered.value,projects.value||[],zone)
    if(!Array.isArray(projects.value))result.partial=true
    return result
  }
  if(filtered.reason instanceof TaskError)throw filtered.reason
  if(!Array.isArray(projects.value))throw projects.reason||new Error()
  // Older API deployments expose project data only. Inbox coverage is uncertain.
  const items=[]
  let successes=0
  for(let i=0;i<projects.value.length;i+=5){
    const batch=await Promise.allSettled(projects.value.slice(i,i+5).map(p=>client('/project/'+encodeURIComponent(p.id)+'/data')))
    for(const r of batch){
      if(r.reason instanceof TaskError)throw r.reason
      if(Array.isArray(r.value?.tasks)){items.push(...r.value.tasks);successes++}
    }
  }
  if(!successes)throw new Error()
  return {...selectTasks(items,projects.value,zone),partial:true}
}
module.exports={tickConfig,authorizeTasks,taskClient,selectTasks,readTasks,TaskError,validId}
