import assert from 'node:assert/strict'
import { access, readFile } from 'node:fs/promises'
import { basename, resolve } from 'node:path'

const catalog = JSON.parse(await readFile(new URL('../site/yq-catalog.json', import.meta.url), 'utf8'))
const directory = process.argv[2]
const keys = ['id', 'name', 'category', 'description', 'protocols', 'interfaces', 'points', 'events', 'sources', 'notes']
const haveText = value => typeof value === 'string' && value.trim() === value && value.length > 0
const expected = ['YQK-9200', 'YQK-9200B', 'YQK-1200', 'YQK-812S', 'YQK3310', 'YQK3510', 'YQK-5510M3',
  'YQK-5001', 'YQK-5002', 'YQK-5003', 'YQK-5004', 'YQK-5005', 'YQK-5006', 'YQK-5007', 'YQK-5008', 'YQK-7001']

assert.equal(catalog.version, 1)
assert.deepEqual(catalog.models.map(model => model.id).sort(), expected.sort())
for (const model of catalog.models) {
  assert.deepEqual(Object.keys(model).sort(), [...keys].sort(), model.id)
  for (const value of [model.name, model.category, model.description]) assert.ok(haveText(value), model.id)
  for (const list of [model.protocols, model.interfaces, model.events, model.notes]) {
    assert.ok(Array.isArray(list) && list.every(haveText), model.id)
    assert.equal(new Set(list).size, list.length, model.id)
  }
  assert.ok(model.sources.length > 0, model.id)
  assert.ok(model.points.length > 0, model.id)
  const filenames = new Set()
  for (const { file, section } of model.sources) {
    assert.equal(file, basename(file))
    assert.match(file, /\.(?:pdf|docx?)$/i)
    assert.ok(haveText(section), model.id)
    if (directory) await access(resolve(directory, file))
    filenames.add(file)
  }
  assert.equal(new Set(model.points.map(point => point.key)).size, model.points.length, model.id)
  for (const { key, name, unit, kind, source } of model.points) {
    assert.match(key, /^[a-z][a-z\d_]+$/)
    assert.ok(haveText(name), model.id + ' ' + key)
    assert.equal(typeof unit, 'string')
    assert.ok(kind === 'number' || kind === 'state')
    if (kind === 'state') assert.equal(unit, '')
    const [file, locator] = source.split(' · ', 2)
    assert.ok(filenames.has(file) && haveText(locator), model.id + ' ' + key)
  }
}

const byId = Object.fromEntries(catalog.models.map(model => [model.id, model]))
for (const id of ['YQK-9200', 'YQK-9200B']) {
  assert.deepEqual(byId[id].protocols, ['Modbus RTU', 'Modbus TCP'])
  assert.equal(byId[id].points.find(point => point.key === 'apparent_power_total').unit, 'kVA')
  assert.equal(byId[id].points.find(point => point.key === 'voltage_phase_a').unit, 'kV')
  assert.ok(byId[id].points.some(point => point.kind === 'state'))
}
assert.ok(byId['YQK-9200'].notes.some(note => note.includes('306 × 179')))
assert.ok(byId['YQK-9200B'].notes.some(note => note.includes('259 × 162')))
assert.ok(byId['YQK-5004'].notes.some(note => note.includes('适用范围')))
assert.deepEqual(byId['YQK-7001'].protocols, [])
const points = catalog.models.reduce((total, model) => total + model.points.length, 0)
const events = catalog.models.reduce((total, model) => total + model.events.length, 0)
console.log(`Validated ${catalog.models.length} catalog models, ${points} points and ${events} event entries.`)
