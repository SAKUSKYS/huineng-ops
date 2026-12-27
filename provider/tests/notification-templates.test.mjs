import test from 'node:test'
import assert from 'node:assert/strict'
import { compareTemplates, validateMessage } from '../site/notification-templates.js'

test('草稿与发布快照按字段比较，验证码可查不可恢复，未变更项不可选', () => {
  const sms = {body:'{message}', signature:'',templateId:''}
  const mail = {subject:'{site}', body:'{message}'}
  const current = {controlSms:{...sms,body:'{code} {minutes}'}, alarmSms:sms, recoverySms:sms,
    alarmEmail:mail, recoveryEmail:mail}
  const archived = structuredClone(current)
  archived.controlSms.templateId = 'OTP_01'
  archived.alarmSms = {...sms,signature:'北区',templateId:'NOTIFY_1'}
  archived.recoveryEmail = {...mail,body:'{message}\n{time}',subject:'{site} 已恢复'}
  const diff = compareTemplates(current,archived)
  assert.deepEqual(diff.map(item => item.count), [1,2,0,0,2])
  assert.deepEqual(diff.filter(item => item.restorable).map(item => item.key), ['alarmSms','recoveryEmail'])
  assert.deepEqual(diff[1].rows[0], {name:'signature',current:'',archived:'北区',changed:true})
  assert.deepEqual(diff[4].rows.map(item => item.name), ['subject','body'])
})

test('操作短信仅可使用操作变量，验证码和有效期必填', () => {
  const check = body => validateMessage('controlSms', {body,signature:'汇能智能',templateId:'SMS_112'})
  assert.equal(check('{site} {device} {action} {code} {minutes}'), '')
  for (const body of ['{site}', '{code}', '{minutes}', '{code} {minutes} {level}', '{{code}} {minutes}']) assert.ok(check(body))
})

test('告警和恢复模板独立校验短信签名、供应商编号和邮件标题', () => {
  for (const key of ['alarmSms','recoverySms','alarmEmail','recoveryEmail']) {
    const item = key.endsWith('Email') ? {subject:'{site} {level}'} : {signature:'',templateId:''}
    assert.equal(validateMessage(key, {...item,body:'{site} {device} {time} {message}'}), '')
    assert.ok(validateMessage(key, {...item,body:'{code} {message}'}))
    assert.ok(validateMessage(key, {...item,body:'{device}'}))
    if (key.endsWith('Email')) {
      assert.equal(validateMessage(key, {...item,body:'{site}\n{message}'}), '')
      assert.ok(validateMessage(key, {subject:'标题\n换行',body:'{message}'}))
    } else {
      assert.ok(validateMessage(key, {...item,signature:'【签名】',body:'{message}'}))
      assert.ok(validateMessage(key, {...item,templateId:'INVALID ID',body:'{message}'}))
    }
  }
})
