import { describe, expect, it, vi } from 'vitest'
import { buildConnectionNotice } from './ConnectionToast'
import {
  TOAST_DURATION_DEFAULT_MS,
  TOAST_DURATION_IMPORTANT_MS,
  createToastCenter,
  duration,
  normalizeProgress,
  priority,
} from './center'

describe('统一悬浮 Toast 状态中心', () => {
  it('同一任务从进度推进到结果保持同一展示实例，过期回执不能消掉新提示', () => {
    const center = createToastCenter()
    const started = center.put('job', {
      kind: 'progress',
      message: '处理中',
      progress: { completed: 1, total: 3 },
    })
    const step2 = center.put('job', {
      kind: 'progress',
      message: '处理中',
      progress: { completed: 2, total: 3 },
    })
    const done = center.put('job', {
      kind: 'success',
      message: '已完成',
    })

    expect(started.fromProgress).toBe(false)
    expect(step2.fromProgress).toBe(true)
    expect(done.fromProgress).toBe(true)
    expect(step2.instance).toBe(started.instance)
    expect(done.instance).toBe(started.instance)
    expect(duration(step2)).toBeNull()
    expect(duration(done)).toBe(TOAST_DURATION_DEFAULT_MS)

    center.dismiss(started)
    expect(center.snapshot()).toBe(done)

    const restarted = center.put('job', { kind: 'progress', message: '重新开始' })
    expect(restarted.fromProgress).toBe(false)
    expect(restarted.instance).not.toBe(started.instance)
    center.dismiss(done)
    expect(center.snapshot()).toBe(restarted)
  })

  it('高优错误插队、同文案去重，关闭错误后恢复底层进度最新状态', () => {
    const center = createToastCenter()
    center.put('job', { kind: 'progress', message: '同步中', progress: { completed: 0, total: 3 } })
    const err1 = center.show('保存失败', 'error')
    const err2 = center.show('保存失败', 'error')

    expect(err2).toBe(err1)
    expect(center.snapshot()).toBe(err1)
    expect(duration(err1)).toBe(TOAST_DURATION_IMPORTANT_MS)
    expect(duration(err1)!).toBeGreaterThan(TOAST_DURATION_DEFAULT_MS)

    center.put('job', { kind: 'progress', message: '同步中', progress: { completed: 2, total: 3 } })
    expect(center.snapshot()).toBe(err1)

    center.dismiss(err1)
    expect(center.snapshot()?.message).toBe('同步中')
    expect(center.snapshot()?.progress).toEqual({ completed: 2, total: 3 })

    center.clear('job')
    expect(center.snapshot()).toBeNull()
  })

  it('常驻故障保持到处理或关闭，且 onDismiss 仅触发一次', () => {
    const center = createToastCenter()
    const onDismiss = vi.fn()
    const blocking = center.put('blocked', {
      kind: 'error',
      message: '后台连接失败',
      persistent: true,
      onDismiss,
    })
    const saved = center.show('已保存', 'success')

    expect(priority(blocking)).toBeGreaterThan(priority(saved))
    expect(duration(blocking)).toBeNull()
    expect(center.snapshot()).toBe(blocking)

    center.dismiss(blocking)
    center.dismiss(blocking)
    expect(onDismiss).toHaveBeenCalledTimes(1)
    expect(center.snapshot()).toBe(saved)
  })

  it('normalizeProgress 裁剪越界进度并忽略无效总数', () => {
    expect(normalizeProgress(undefined)).toBeUndefined()
    expect(normalizeProgress({ completed: 1, total: 0 })).toBeUndefined()
    expect(normalizeProgress({ completed: 1, total: -3 })).toBeUndefined()
    expect(normalizeProgress({ completed: -5, total: 4 })).toEqual({ completed: 0, total: 4 })
    expect(normalizeProgress({ completed: 9, total: 4 })).toEqual({ completed: 4, total: 4 })
    expect(normalizeProgress({ completed: 1.8, total: 3.9 })).toEqual({ completed: 1, total: 3 })
  })

  it('buildConnectionNotice 在启动、就绪与失败态生成一致的阻塞提示', () => {
    const base = {
      connectionError: null as string | null,
      canPickDataDir: true,
      onRetry: vi.fn(),
      onPickDataDir: vi.fn(),
      onDismissConnectionError: vi.fn(),
    }

    const starting = buildConnectionNotice({ ...base, phase: 'starting' })
    expect(starting?.kind).toBe('progress')
    expect(starting?.persistent).toBeUndefined()

    expect(buildConnectionNotice({ ...base, phase: 'ready', connectionError: 'ignored' })).toBeUndefined()
    expect(buildConnectionNotice({ ...base, phase: 'failed', connectionError: null })).toBeUndefined()

    const failedDesktop = buildConnectionNotice({
      ...base,
      phase: 'failed',
      connectionError: '端口连接超时',
    })
    expect(failedDesktop?.kind).toBe('error')
    expect(failedDesktop?.persistent).toBe(true)
    expect(failedDesktop?.actions?.map(item => item.label)).toEqual(['重试', '数据目录'])

    const failedBrowser = buildConnectionNotice({
      ...base,
      phase: 'failed',
      canPickDataDir: false,
      connectionError: '端口连接超时',
    })
    expect(failedBrowser?.actions?.map(item => item.label)).toEqual(['重试'])
  })
})
