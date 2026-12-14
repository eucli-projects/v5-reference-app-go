import type { BackendPhase } from '../types'
import type { NoticeAction, ToastEntry } from './center'
import { ToastViewport } from './Toast'

type AppFeedbackProps = {
  phase: BackendPhase
  connectionError: string | null
  canPickDataDir: boolean
  paused?: boolean
  onRetry: () => void
  onPickDataDir: () => void
  onDismissConnectionError: () => void
}

// 连接失败属于阻塞态：动作回调始终直连最新客户端实例，不受切换目录或重试失败影响。
export function buildConnectionNotice(props: AppFeedbackProps): ToastEntry | undefined {
  if (props.phase === 'starting') {
    return {
      key: 'connection',
      instance: -1,
      kind: 'progress',
      fromProgress: false,
      message: '正在连接后台…',
    }
  }
  if (!props.connectionError || props.phase === 'ready') return undefined

  const actions: NoticeAction[] = [{ label: '重试', run: props.onRetry }]
  if (props.canPickDataDir) {
    actions.push({ label: '数据目录', run: props.onPickDataDir })
  }

  return {
    key: 'connection',
    instance: -2,
    kind: 'error',
    persistent: true,
    fromProgress: false,
    message: `后台暂不可用：${props.connectionError}`,
    actions,
    onDismiss: props.onDismissConnectionError,
  }
}

export function AppFeedback(props: AppFeedbackProps) {
  return <ToastViewport paused={props.paused} override={buildConnectionNotice(props)} />
}
