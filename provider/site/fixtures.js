export const BASE_DATE = '2026-12-16'
export const OPERATOR = '服务专员 · 陈屿'

export const modules = {
  monitoring: { name: '基础监测', detail: '运行总览、实时测点和设备状态' },
  analytics: { name: '数据分析', detail: '历史趋势、曲线对比、用能分析和报表' },
  operations: { name: '告警运维', detail: '告警处置、工单和巡检计划' },
  diagrams: { name: '图形配置', detail: '一次图组态编辑和发布' },
  'power-quality': { name: '电能质量', detail: '波形复盘、趋势与频谱分析' },
}

export const levels = { 3: '紧急', 2: '严重', 1: '普通' }
export const channels = { popup: '站内弹窗', sound: '本机声音', email: '邮件', sms: '短信', wecom: '企业微信', dingtalk: '钉钉' }
export const eventKinds = { authorization: '平台授权', assistance: '客户协助', policy: '配置草稿' }

function sites(names, offline, prefix) {
  return names.map((name, index) => ({
    id: prefix + '-' + (index + 1).toString().padStart(2, '0'),
    name,
    status: index === offline ? 'offline' : 'online',
    syncedAt: index === offline ? '11:42:06' : ['12:29:54', '12:29:52', '12:29:46', '12:29:40'][index],
  }))
}

function client(id, name, city, owner, version, until, capabilities, siteList, offline = -1) {
  return {
    id, name, city, owner, version, until, capabilities, sites: sites(siteList, offline, id),
    policy: { levels: [3, 2], channels: ['popup', 'email'] },
  }
}

export function demoState(now = Date.now()) {
  return {
    clients: [
      client('HN-2401', '云栖智造园', '浙江 · 杭州', '沈工', '0.6.0', '2026-12-23',
        ['monitoring', 'operations'], ['东区变电所', '西区配电房', '研发楼配电站', '光伏并网站'], 1),
      client('HN-2402', '澜桥精工基地', '江苏 · 苏州', '程工', '0.6.0', '2027-05-31',
        ['monitoring', 'analytics', 'operations'], ['一号动力站', '二号动力站', '空压站'], 0),
      client('HN-2403', '海曙冷链港', '浙江 · 宁波', '周工', '0.5.8', '2027-02-28',
        ['monitoring', 'operations'], ['冷库配电站', '物流分拨站', '制冷机房'], 2),
      client('HN-2404', '东澜科创园', '江苏 · 无锡', '邱工', '0.6.0', '2027-08-31',
        ['monitoring', 'analytics', 'diagrams'], ['A 区中心站', '联合实验楼', '地下配电室', '分布式光伏站']),
      client('HN-2405', '北湾光储园', '江苏 · 南京', '郑工', '0.6.0', '2026-12-28',
        ['monitoring', 'analytics'], ['储能接入站', '光伏汇集站', '生产区配电室']),
      client('HN-2406', '锦澄数据中心', '江苏 · 常州', '戚工', '0.6.0', '2027-06-30',
        ['monitoring', 'analytics', 'operations', 'diagrams'], ['南区总降站', '北区总降站', '应急电源站']),
      client('HN-2407', '桥西车辆基地', '浙江 · 杭州', '陆工', '0.5.9', '2027-03-31',
        ['monitoring', 'operations'], ['检修库变电站', '停车列检库']),
      client('HN-2408', '禾兴纺织园', '浙江 · 嘉兴', '许工', '0.6.0', '2027-07-31',
        ['monitoring', 'analytics', 'operations'], ['染整车间配电站', '蒸汽动力站', '污水配电站']),
    ],
    incidents: [
      { id: 'E-4585', customer: 'HN-2401', site: 1, level: 3, label: '站点通讯中断', detail: '采集网关超时，最后同步于 11:42:06', age: '47 分钟', at: '11:42' },
      { id: 'E-4582', customer: 'HN-2402', site: 0, level: 3, label: '进线过流未恢复', detail: '1 号进线电流连续超限，站点已离线', age: '36 分钟', at: '11:53' },
      { id: 'E-4578', customer: 'HN-2406', site: 0, level: 3, label: '母线电压异常', detail: '南区总降站 10 kV 母线电压低于限值', age: '31 分钟', at: '11:58' },
      { id: 'E-4569', customer: 'HN-2404', site: 2, level: 3, label: '变压器温度越限', detail: '地下配电室 2 号变压器温度偏高', age: '24 分钟', at: '12:05' },
      { id: 'E-4565', customer: 'HN-2403', site: 2, level: 2, label: '测点数据停止更新', detail: '制冷机房采集间歇异常，复核网关状态', age: '18 分钟', at: '12:11' },
      { id: 'E-4561', customer: 'HN-2408', site: 1, level: 1, label: '支路功率偏高', detail: '蒸汽动力站辅机支路功率高于参考值', age: '11 分钟', at: '12:18' },
    ],
    requests: [
      { id: 'AS-018', customer: 'HN-2401', site: 1, status: 'pending', reason: '请协助核对站点断流后紧急值班通知的接收范围。', requested: '2026-12-16 12:08' },
      { id: 'AS-017', customer: 'HN-2402', site: 0, status: 'approved', reason: '需要整理告警通知渠道和告警恢复的接收设置。', requested: '2026-12-16 11:40', approvedUntil: now + 86_400_000, duration: 15 },
      { id: 'AS-016', customer: 'HN-2404', site: 2, status: 'ended', reason: '核对科创园夜班的站内通知策略。', requested: '2026-12-16 10:06', duration: 15 },
    ],
    session: null,
    audit: [
      { id: 'SR-103', kind: 'assistance', customer: 'HN-2401', action: '收到协助申请', outcome: '待客户批准', actor: '客户 · 沈工', time: '2026-12-16 12:08', description: '申请检查西区配电房的通知接收范围。' },
      { id: 'SR-102', kind: 'assistance', customer: 'HN-2402', action: '客户批准协助', outcome: '已批准', actor: '客户 · 程工', time: '2026-12-16 11:46', description: '一号动力站 · 告警通知策略草稿 · 15 分钟权限。' },
      { id: 'SR-101', kind: 'authorization', customer: 'HN-2405', action: '续期用能分析', outcome: '本机已生效', actor: OPERATOR, time: '2026-12-15 16:48', description: '服务有效期更新至 2026-12-28。' },
    ],
  }
}

export const trends = {
  day: {
    labels: ['12:00', '14:00', '16:00', '18:00', '20:00', '22:00', '00:00', '02:00', '04:00', '06:00', '08:00', '10:00', '12:30'],
    values: [25, 25, 24, 24, 25, 25, 24, 24, 24, 23, 24, 23, 22],
  },
  week: {
    labels: ['12/10', '12/11', '12/12', '12/13', '12/14', '12/15', '12/16'],
    values: [21, 23, 24, 23, 25, 24, 22],
  },
}
