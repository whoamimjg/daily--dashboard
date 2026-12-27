const test=require('node:test')
const assert=require('node:assert/strict')
const {forecast,loadWeather}=require('../lib/weather')
const now=new Date('2026-12-31T16:00:00-05:00')
const period={name:'Today',startTime:'2026-12-31T15:00:00-05:00',endTime:'2026-12-31T18:00:00-05:00',temperature:0,temperatureUnit:'F',isDaytime:true,probabilityOfPrecipitation:{value:0}}
test('Ohio dates cross year boundaries and preserve zero versus unavailable',()=>{
 const days=forecast([period,{...period,startTime:period.endTime,endTime:'2027-01-01T06:00:00-05:00',isDaytime:false,probabilityOfPrecipitation:{value:null}}],now)
 assert.deepEqual(days.map(d=>d.date),['2026-12-31','2027-01-01','2027-01-02'])
 assert.equal(days[0].day.temp,0)
 assert.equal(days[0].day.chance,0)
 assert.equal(days[0].night.chance,null)
})
test('one city outage leaves the other available',async t=>{
 t.mock.method(global,'fetch',async url=>({ok:url.includes('83,65'),json:()=>({properties:{periods:[{...period,startTime:new Date().toISOString(),endTime:new Date(Date.now()+3600000).toISOString()}]}})}))
 const [cleveland,akron]=await loadWeather()
 assert.equal(cleveland.days.length,3)
 assert.equal(akron.error,'Forecast unavailable')
})
test('weather requires dashboard login',async()=>{
 Object.assign(process.env,{DASHBOARD_USER:'test',DASHBOARD_PASSWORD:'test'})
 const res={setHeader(){},status(n){this.code=n;return this},end(){}}
 await require('../api/weather')({headers:{}},res)
 assert.equal(res.code,401)
})
