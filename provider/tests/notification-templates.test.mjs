import test from 'node:test'
import assert from 'node:assert/strict'
import { validateMessage } from '../site/notification-templates.js'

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
