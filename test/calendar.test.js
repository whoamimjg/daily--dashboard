const test=require('node:test')
const assert=require('node:assert/strict')
const {calendarConfig,readCalendar}=require('../lib/calendar')
const {config}=require('../lib/mail')
const start='2026-12-27T05:00:00Z',end='2027-01-03T05:00:00Z'
test('Calendar grants stay separate from Mail',async()=>{
 for(const account of ['Work','Personal']){
  const c=calendarConfig(account)
  assert.equal(c.prefix,config(account).prefix+'_CALENDAR')
  assert.doesNotMatch(c.scope,/mail/i)
  assert.match(c.scope,/calendar/i)
 }
 const res={setHeader(){},status(n){this.code=n;return this},end(){}}
 Object.assign(process.env,{DASHBOARD_USER:'test',DASHBOARD_PASSWORD:'test'})
 await require('../api/calendar')({headers:{}},res)
 assert.equal(res.code,401)
})
test('Google pages, all-day dates, declined and cancelled events',async t=>{
 const event={summary:'Trip',start:{date:'2026-12-27'},end:{date:'2026-12-29'},htmlLink:'javascript:alert(1)'}
 t.mock.method(global,'fetch',async url=>({ok:true,json:()=>url.endsWith('/token')?{access_token:'sample'}:
   url.includes('pageToken=two')?{items:[event]}:{nextPageToken:'two',items:[{...event,status:'cancelled'},{...event,attendees:[{self:true,responseStatus:'declined'}]}]}}))
 const result=await readCalendar(calendarConfig('Personal'),start,end,'America/New_York')
 assert.equal(result.events.length,1)
 assert.equal(result.events[0].start,'2026-12-27')
 assert.equal(result.events[0].link,undefined)
 assert.equal(result.partial,false)
})
test('Microsoft UTC and incomplete pagination',async t=>{
 const event={subject:'Meeting',start:{dateTime:'2026-12-27T17:00:00.0000000'},end:{dateTime:'2026-12-27T18:00:00'},isAllDay:false}
 t.mock.method(global,'fetch',async url=>({ok:true,json:()=>url.endsWith('/token')?{access_token:'sample'}:
   {value:[event,{...event,isCancelled:true}],'@odata.nextLink':'https://other.example.com/'}}))
 const result=await readCalendar(calendarConfig('Work'),start,end,'America/New_York')
 assert.equal(result.events.length,1)
 assert.equal(result.events[0].start,'2026-12-27T17:00:00.000Z')
 assert.equal(result.partial,true)
})
test('agenda merges shared invitations, repeats multi-day entries and excludes day eight',()=>{
 const html=require('node:fs').readFileSync('lib/dashboard.html','utf8')
 const agenda=new Function('calendars','accounts','escapeText',html.slice(html.indexOf('function day('),html.indexOf('function renderCalendar('))+';return {agenda,day,dateKey}')
 const boxes={Work:{events:[]},Personal:{events:[]}}
 const view=agenda(boxes,Object.keys(boxes),String)
 const date=n=>view.dateKey(view.day(n))
 const event={title:'Trip',uid:'both',allDay:true,start:date(0),end:date(2)}
 boxes.Work.events.push(event)
 boxes.Personal.events.push(event,{...event,start:date(7),end:date(8)})
 const result=view.agenda()
 assert.equal(result.total,1)
 assert.equal(result.today,1)
 assert.equal(result.html.match(/Work \+ Personal/g).length,2)
})
