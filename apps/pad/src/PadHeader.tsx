import { ClipboardCheck, ListChecks, LogOut, MapPin, UserRound, Wifi, WifiOff } from 'lucide-preact'
import type { PadAccount } from './account'
import { StationPicker, type StationSwitch } from './StationPicker'

export type Session = { account: PadAccount; signal: AbortSignal; logout: () => void }

interface HeaderProps {
  session?: Session
  station?: string
  sites?: StationSwitch
  connection: string
  problem: boolean
  production?: boolean
  locked: boolean
  onSwitch: () => void
}

export function PadHeader({
  session,
  station,
  sites,
  connection,
  problem,
  production = false,
  locked,
  onSwitch,
}: HeaderProps) {
  return (
    <>
      <header class={session ? 'topbar signed-in' : 'topbar'}>
        <div class="brand">
          <img src="/mark.svg" alt="" width="36" height="36" />
          电力云平台
        </div>
        <span class="section-title">{production ? '生产执行' : '现场巡检'}</span>
        <span class="station">
          <MapPin size={18} />
          {!session && sites ? <StationPicker sites={sites} /> : (station ?? (session ? '核对站点' : '虚构样例'))}
        </span>
        <span class={`connection${problem ? ' interrupted' : ''}`} role="status">
          {problem ? <WifiOff size={19} /> : <Wifi size={19} />}
          {connection}
        </span>
        {session ? (
          <>
            <span class="account-name" title={session.account.username}>
              <UserRound size={18} />
              <bdi>{session.account.username}</bdi>
            </span>
            <button type="button" class="logout" onClick={session.logout}>
              <LogOut size={18} />
              退出登录
            </button>
          </>
        ) : (
          <span class="role">
            <UserRound size={18} />
            {production ? '运行员' : '巡检员'}
          </span>
        )}
      </header>
      <nav class="pad-modes" aria-label="现场任务类型">
        <button
          type="button"
          disabled={production && locked}
          aria-pressed={!production}
          onClick={() => production && onSwitch()}
        >
          <ClipboardCheck size={19} />
          巡检任务
        </button>
        <button
          type="button"
          disabled={!production && locked}
          aria-pressed={production}
          onClick={() => !production && onSwitch()}
        >
          <ListChecks size={19} />
          生产待办
        </button>
        <span>本机虚构演练</span>
      </nav>
    </>
  )
}
