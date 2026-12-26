import './setup-mock-idb.mjs'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { createHash } from 'node:crypto'
import { realpathSync } from 'node:fs'
import { basename, relative, isAbsolute } from 'node:path'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, copyFileSync, existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as sleep } from 'node:timers/promises'
import { mock } from 'node:test'
import vm from 'node:vm'
import { browserRuntime, browserTabs, browserWindows, browserIdle } from '../src/extension/common/browserApi.ts'
import { extensionStorageManager } from '../src/extension/background/storage.ts'
import { ExtensionTracker } from '../src/extension/background/tracker.ts'
import { calculateSessionReview, calculateAuthoritativeStudyMetrics } from '../src/core/utils/authoritativeStudyCalculation.ts'
import { generateEffectiveClassificationTimeline } from '../src/core/utils/effectiveClassificationTimeline.ts'
import { youtubeClassificationService } from '../src/core/services/youtubeClassificationService.ts'
import { dataModeService } from '../src/core/services/dataModeService.ts'

const host = process.env.DAYBIT_FIXTURE_HOST
assert.ok(host && existsSync(host), 'Set DAYBIT_FIXTURE_HOST to the debug native-host executable')
const dir = mkdtempSync(join(tmpdir(), 'daybit-acceptance-'))
const scope = realpathSync(process.env.DAYBIT_FIXTURE_ROOT)
const inside = relative(scope,realpathSync(dir))
assert.ok(inside && !inside.startsWith('..') && !isAbsolute(inside), 'Disposable root required')
assert.equal(basename(host),'daybit-host.exe')
assert.equal(createHash('sha256').update(readFileSync(host)).digest('hex'),process.env.DAYBIT_FIXTURE_SHA256)
const exe = join(dir, 'daybit-host.exe')
copyFileSync(host, exe)
assert.equal(createHash('sha256').update(readFileSync(exe)).digest('hex'),process.env.DAYBIT_FIXTURE_SHA256)
const dbPath = join(dir, 'fixture.db')
const db = new DatabaseSync(dbPath)
db.exec('CREATE TABLE _schema_migrations(version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL, checksum TEXT NOT NULL)')
const env = { ...process.env, APPDATA: dir, LOCALAPPDATA: dir, HOME: dir, DAYBIT_DB_PATH: dbPath }
delete env.DAYBIT_DEV_MODE
const origin = 'chrome-extension://mkiklibmjakkbpdlalfdabocieimhjcj/'
function send(message) {
  const json = Buffer.from(JSON.stringify(message))
  const frame = Buffer.alloc(4)
  frame.writeUInt32LE(json.length)
  const child = spawnSync(exe, [origin], { cwd: dir, env, input: Buffer.concat([frame, json]), timeout: 5000 })
  assert.equal(child.status, 0, String(child.stderr))
  assert.equal(child.stdout.readUInt32LE(), child.stdout.length - 4)
  return JSON.parse(child.stdout.subarray(4))
}
const ping = send({type:'ping'}); assert.ok(ping.databaseReady,JSON.stringify(send({domain:'fixture.example',browserFamily:'brave'})))
const long = process.argv.includes('--five-minute')
const gross = long ? 300 : 25
const step = long ? 10 : 5
const studySeconds = long ? 250 : 15
const ordinarySeconds = gross - studySeconds - step
const start = Math.floor(Date.now()/1000)*1000 - (long ? 0 : gross * 1000)
const iso = ms => new Date(ms).toISOString()
const stamp = iso(start)
const date = iso(start).slice(0, 10)
db.prepare("INSERT INTO tracking_settings(id,user_id,device_id,app_consent,website_consent,idle_consent,app_tracking_enabled,website_tracking_enabled,idle_detection_enabled,created_at,updated_at,youtube_consent,youtube_tracking_enabled,tracking_detail_level) VALUES ('s','u','d','granted','granted','prompt',1,1,0,?,?,'granted',1,'detailed')").run(stamp,stamp)
db.exec("UPDATE tracking_settings SET cycle_timezone='UTC', cycle_reset_time='00:00'")
const rule = db.prepare("INSERT INTO classification_rules(id,user_id,target_type,match_pattern,classification,category,is_enabled,priority,created_at,updated_at) VALUES (?,'u',?,?,?,?,?,1,?,?)")
for (const row of [
  ['channel','url_pattern','youtube:channel:@fixturechannel','Productive','Study',1],
  ['playlist','url_pattern','youtube:playlist:PLmIxEd01234567','Neutral','Other',0],
  ['fallback','domain','youtube.com','Unproductive','Other',1],
  ['ordinary','app','brave.exe','Neutral','Other',1],
]) rule.run(...row,stamp,stamp)
db.prepare("INSERT INTO daily_app_aggregates(id,user_id,device_id,date,app_name,category,classification,total_seconds,created_at,updated_at) VALUES ('agg','u','d',?,'brave.exe','Browsing','Neutral',?, ?,?)").run(date,gross,stamp,stamp)
db.prepare("INSERT INTO activity_sessions(id,user_id,device_id,source,source_type,app_name,start_time,end_time,duration_seconds,classification,category,created_at,updated_at) VALUES ('parent','u','d','desktop_agent','app','brave.exe',?,?,?,'Neutral','Browsing',?,?)").run(stamp,iso(start+gross*1000),gross,stamp,stamp)
const tab = { id: 3, windowId: 2, active: true, incognito: false, url: 'https://www.youtube.com/watch?v=AbCdEfGhIjK&list=PLmIxEd01234567' }
browserTabs.query = async () => [tab]
browserWindows.getLastFocused = async () => ({ id: 2, focused: true, incognito: false, tabs: [tab] })
browserIdle.queryState = async () => 'active'
Object.defineProperty(navigator,'brave',{ value: { isBrave: async () => true } })
const sent = []
browserRuntime.sendNativeMessage = async (_host, msg) => {
  const res = send(msg)
  if (msg.duration_delta_seconds) {
    sent.push({ msg, res })
    assert.equal(res.status,'recorded',JSON.stringify(res))
  }
  return res
}
const channel = 'UCabcdefghijklmnopqrstuv'
let reads = 0, hydrated = false
const page = { getAttribute: () => 'AbCdEfGhIjK', querySelector: s => s.includes('channelId') ? {getAttribute: () => channel} : null,
  querySelectorAll: () => [{getAttribute: () => '/@FixtureChannel'}] }
const doc = { visibilityState:'visible', hasFocus: () => true, querySelector: () => hydrated ? page : null }
let listener
const runtime = { id:'fixture', onMessage:{ addListener(fn) { listener=fn } } }
vm.runInNewContext(readFileSync(resolve('dist-extension/chromium/youtubeIdentity.js'),'utf8'), { window:{ location:tab }, document:doc, chrome:{runtime},URL })
browserTabs.readWatchIdentity = async () => { reads++; let reply; listener({type:'READ_WATCH_IDENTITY'}, {id:'fixture'}, r => reply=r); return reply }
Object.defineProperty(tab,'href',{ get: () => tab.url })
dataModeService.setMode('real')
await extensionStorageManager.initialize()
await extensionStorageManager.updateSettings({ websiteConsent:'granted', websiteTrackingEnabled:true, youtubeConsent:'prompt', youtubeTrackingEnabled:false })
mock.timers.enable({apis:['Date'],now:start})
let elapsed = 0
Object.defineProperty(performance,'now',{ value:()=>elapsed, configurable:true })
async function tick(seconds) {
  if (long) await sleep(seconds*1000)
  elapsed+=seconds*1000
  mock.timers.tick(seconds*1000)
}
await extensionStorageManager.activateWebsiteTrackingSession()
const tracker = new ExtensionTracker()
await tracker.start()
await tracker.inspectCurrentState()
assert.equal(tracker.activeSession?.videoId,'AbCdEfGhIjK')
tracker.stopActiveCheckpointTimer()
await tick(step)
hydrated = true
await tracker.inspectCurrentState()
assert.equal(tracker.activeSession?.channelHandle,'@fixturechannel')
tracker.stopActiveCheckpointTimer()
for (let n=step; n<studySeconds; n+=step) {
  await tick(step)
  await tracker.handlePeriodicCheckpoint()
  tracker.stopActiveCheckpointTimer()
}
await tick(step)
tab.url='https://fixture.example/'
await tracker.inspectCurrentState()
tracker.stopActiveCheckpointTimer()
for (let n=0; n<ordinarySeconds; n+=step) {
  await tick(step)
  await tracker.handlePeriodicCheckpoint()
  tracker.stopActiveCheckpointTimer()
}
tracker.stopTrackingImmediate()
mock.timers.reset()
const rows=db.prepare('SELECT * FROM activity_sessions ORDER BY start_time').all()
assert.deepEqual(rows.filter(r=>r.domain).map(r=>[r.domain,r.duration_seconds,r.classification,r.category]), [
  ['youtube.com',step,'Unproductive','Other'],
  ...Array.from({length: studySeconds/step},()=>['youtube.com',step,'Productive','Study']),
  ...Array.from({length: ordinarySeconds/step},()=>['fixture.example',step,'Neutral','Other']),
])
for(const {msg} of sent.filter(({msg})=>msg.channel_handle)) assert.equal(msg.channel_id,channel)
const pairs = rows.filter(r => r.canonical_channel_id)
assert.equal(pairs.length,studySeconds/step)
assert.ok(pairs.every(r => r.canonical_channel_id === channel && r.channel_id === '@fixturechannel'))
const sessions = rows.map(r=>({id:r.id, source:r.source, sourceType:r.source_type, appName:r.app_name, domain:r.domain,
  startTime:r.start_time,endTime:r.end_time,durationSeconds:r.duration_seconds,classification:r.classification,category:r.category,
  youtubeMetadata:r.video_id ? {videoId:r.video_id,channelId:r.canonical_channel_id ?? r.channel_id,channelHandle:r.channel_id?.startsWith('@') ? r.channel_id : undefined,playlistId:r.playlist_id} : undefined}))
const options={trackingSessions:sessions, studyResources:[],idleSessions:[]}
const review=calculateSessionReview({...options,startTime:stamp,endTime:iso(start+gross*1000)})
const tl=generateEffectiveClassificationTimeline({sessions,timeRange:{startMs:start,endMs:start+gross*1000}})
assert.deepEqual([tl.activeAppSeconds,tl.studyResourceSeconds,review.resourceOverlapSeconds,review.nonStudyAppSeconds,review.totalStudyIncrementSeconds],[gross,studySeconds,studySeconds,gross-studySeconds,0])
const metrics=calculateAuthoritativeStudyMetrics({...options,studySessions:[],cycleConfig:{resetTime:'00:00',timezone:'UTC',weekStartDay:'monday'},selectedDate:new Date(start),period:'Daily'})
assert.equal(metrics.studyResourcesScreenSeconds,studySeconds)
const staleVersion = extensionStorageManager.getYouTubePreferenceVersion()
const revoke = extensionStorageManager.setYouTubePreference('revoked',false)
const staleGrant = extensionStorageManager.setYouTubePreference('granted',true,staleVersion)
await Promise.all([revoke,staleGrant])
const closed = await extensionStorageManager.getSettings()
assert.equal(closed.youtubeConsent,'revoked')
assert.equal(closed.youtubeTrackingEnabled,false)
console.log(JSON.stringify({websiteRows:rows.filter(r=>r.domain).length,reads,study:tl.studyResourceSeconds,nonStudy:review.nonStudyAppSeconds,additionalManual:review.totalStudyIncrementSeconds}))
db.close()


