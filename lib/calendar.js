const {config,exchange}=require('./mail')

function calendarConfig(account){
  const c=config(account)
  c.prefix+='_CALENDAR'
  c.refresh_token=process.env[c.prefix+'_REFRESH_TOKEN']?.trim()
  c.scope=c.work?'offline_access Calendars.Read':'https://www.googleapis.com/auth/calendar.events.readonly'
  return c
}
class CalendarError extends Error {}
function event(item,work){
  if(work ? item.isCancelled || item.responseStatus?.response==='declined' :
    item.status==='cancelled'||item.attendees?.some(a=>a.self&&a.responseStatus==='declined')) return null
  const allDay=work?item.isAllDay:Boolean(item.start?.date)
  const stamp=point=>{
    if(allDay)return (point.date||point.dateTime).slice(0,10)
    const value=point.dateTime
    // Graph returns UTC when the Outlook timezone preference is UTC.
    return new Date(work&&!/(Z|[+-]\d\d:\d\d)$/i.test(value)?value+'Z':value).toISOString()
  }
  let link
  try{
    const url=new URL(work?item.webLink:item.htmlLink)
    if(url.protocol==='https:' && (work?['outlook.office.com','outlook.office365.com','outlook.live.com']:['calendar.google.com','www.google.com']).includes(url.hostname))link=url.href
  }catch{}
  return {title:(work?item.subject:item.summary)||'Busy',location:work?item.location?.displayName:item.location,
    start:stamp(item.start),end:stamp(item.end),allDay,link,uid:item.iCalUId||item.iCalUID}
}
async function readCalendar(c,start,end,zone){
  const signal=AbortSignal.timeout(18000)
  let token
  try{
    token=(await exchange(c,{grant_type:'refresh_token',refresh_token:c.refresh_token},signal)).access_token
  }catch{throw new CalendarError('Token refresh failed. Retry or reconnect Calendar.')}
  if(!token)throw new CalendarError('Reconnect Calendar.')
  const root=c.work?'https://graph.microsoft.com/v1.0/me/calendarView':'https://www.googleapis.com/calendar/v3/calendars/primary/events'
  const query=c.work?{startDateTime:start,endDateTime:end,$top:250,$select:'subject,start,end,location,isAllDay,isCancelled,responseStatus,iCalUId,webLink'}:
    {timeMin:start,timeMax:end,timeZone:zone,singleEvents:true,orderBy:'startTime',maxResults:250,fields:'nextPageToken,items(summary,start,end,location,status,htmlLink,iCalUID,attendees(self,responseStatus))'}
  let url=root+'?'+new URLSearchParams(query)
  const events=[]
  let partial=false
  for(let page=0;url&&page<8;page++){
    try{
      if(new URL(url).origin!==new URL(root).origin)throw new Error()
      const response=await fetch(url,{signal,redirect:'error',headers:{Authorization:'Bearer '+token,...(c.work?{Prefer:'outlook.timezone="UTC"'}:{})}})
      const data=await response.json()
      if(!response.ok){
        if(!c.work && (data.error?.errors?.[0]?.reason==='accessNotConfigured'||data.error?.details?.some(d=>d.reason==='SERVICE_DISABLED')))
          throw new CalendarError('Enable Google Calendar API in your OAuth project, then refresh.')
        if([401,403].includes(response.status))throw new CalendarError('Calendar access denied. Check permissions and reconnect.')
        throw new Error()
      }
      for(const item of (c.work?data.value:data.items||[])){
        try{const entry=event(item,c.work);if(entry)events.push(entry)}catch{partial=true}
      }
      url=c.work?data['@odata.nextLink']:data.nextPageToken?root+'?'+new URLSearchParams({...query,pageToken:data.nextPageToken}):null
    }catch(error){
      if(!page)throw error
      partial=true
      break
    }
  }
  return {events,partial:partial||Boolean(url)}
}
module.exports={calendarConfig,readCalendar,CalendarError}
