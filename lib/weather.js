const locations={'Cleveland':'83,65','Akron':'91,47'}
const eastern=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'})
function forecast(periods,now=new Date()){
  const midnight=Date.parse(eastern.format(now))
  const days=Array.from({length:3},(_,i)=>({
    date:new Date(midnight+i*86400000).toISOString().slice(0,10),day:null,night:null
  }))
  for(const p of periods){
    if(!(Date.parse(p.endTime)>now.getTime())||!Number.isFinite(Date.parse(p.startTime)))continue
    const date=eastern.format(new Date(p.startTime))
    const entry=days.find(d=>d.date===date)
    // Before sunrise the previous night's remainder may precede today's forecast.
    if(!entry||(!p.isDaytime&&/overnight|this morning/i.test(p.name)))continue
    const chance=p.probabilityOfPrecipitation?.value
    entry[p.isDaytime?'day':'night']={
      temp:Number.isFinite(p.temperature)&&p.temperatureUnit==='F'?p.temperature:null,
      chance:Number.isFinite(chance)&&chance>=0&&chance<=100?chance:null,
      summary:p.shortForecast||''
    }
  }
  return days
}
async function loadCity([city,grid]){
  try{
    const response=await fetch('https://api.weather.gov/gridpoints/CLE/'+grid+'/forecast',{
      headers:{'User-Agent':'Daybreak (https://daily-dashboard-seven-omega.vercel.app/about.html)',Accept:'application/geo+json'},
      signal:AbortSignal.timeout(10000),redirect:'error',cache:'no-store'})
    if(!response.ok)throw new Error()
    const {properties}=await response.json()
    const days=forecast(properties.periods)
    if(!days.some(d=>d.day||d.night))throw new Error()
    return {city,days,issued:properties.updateTime||properties.updated}
  }catch{return {city,error:'Forecast unavailable'}}
}
module.exports={forecast,loadWeather:()=>Promise.all(Object.entries(locations).map(loadCity))}
