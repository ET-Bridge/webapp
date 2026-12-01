import React, { useEffect, useState } from 'react'
import { Award, GraduationCap, Loader2, TrendingUp } from 'lucide-react'
import { etlabClient } from '../api/client'
import { InternalResult, KtuResults, SemesterOption } from '../api/types'

type View = 'internals' | 'university'

const selectClass =
  'w-full sm:w-64 rounded-xl px-3.5 py-2.5 text-sm font-semibold bg-zinc-900 border border-zinc-800 text-white ' +
  'light:bg-white light:border-slate-300 light:text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand-500/50'

const fmt = (v: number | null | undefined, digits = 0) =>
  v === null || v === undefined ? '-' : digits > 0 ? v.toFixed(digits) : String(v)

/** ETLab's Results page: Internals (per sem_id) and University/KTU (per sem_position). */
export const ResultsPanel: React.FC = () => {
  const [view, setView] = useState<View>('internals')

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-2 p-1 rounded-2xl bg-zinc-900/90 border border-zinc-800 light:bg-slate-200 light:border-slate-300">
        {(['internals', 'university'] as const).map(v => (
          <button
            key={v}
            onClick={() => setView(v)}
            className={`py-2.5 rounded-xl text-sm font-bold transition-all ${
              view === v ? 'bg-brand-600 text-white shadow-sm' : 'text-zinc-400 light:text-slate-600 hover:text-white light:hover:text-slate-900'
            }`}
          >
            {v === 'internals' ? 'Internals' : 'University'}
          </button>
        ))}
      </div>
      {view === 'internals' ? <InternalsView /> : <UniversityView />}
    </div>
  )
}

const Loading = () => (
  <div className="py-16 flex justify-center text-zinc-500">
    <Loader2 className="w-6 h-6 animate-spin" />
  </div>
)

const Empty: React.FC<{ icon: React.ElementType; text: string }> = ({ icon: Icon, text }) => (
  <div className="py-16 text-center text-zinc-500 glass-panel rounded-2xl border border-zinc-800 light:border-slate-200">
    <Icon className="w-10 h-10 mx-auto mb-3 opacity-40 text-brand-400" />
    <p className="text-sm font-medium text-zinc-400 light:text-slate-500">{text}</p>
  </div>
)

const InternalsView: React.FC = () => {
  const [semesters, setSemesters] = useState<SemesterOption[] | null>(null)
  const [semId, setSemId] = useState<number | undefined>(undefined)
  const [rows, setRows] = useState<InternalResult[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    etlabClient.getSemesterList().then(list => {
      setSemesters(list)
      // ETLab lists semesters oldest first; the last one is the current semester.
      if (list.length) setSemId(prev => prev ?? list[list.length - 1].id)
    })
  }, [])

  useEffect(() => {
    if (semesters === null) return
    let cancelled = false
    setRows(null)
    setError(null)
    etlabClient.getInternalResults(semId)
      .then(r => { if (!cancelled) setRows(r) })
      .catch(e => { if (!cancelled) setError(e instanceof Error ? e.message : String(e)) })
    return () => { cancelled = true }
  }, [semId, semesters])

  return (
    <div className="space-y-4">
      {semesters && semesters.length > 0 && (
        <label className="block space-y-1.5">
          <span className="text-xs font-semibold text-zinc-400 light:text-slate-500">Semester</span>
          <select className={selectClass} value={semId ?? ''} onChange={e => setSemId(Number(e.target.value))}>
            {semesters.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </label>
      )}

      {error ? (
        <Empty icon={Award} text={error} />
      ) : rows === null ? (
        <Loading />
      ) : rows.length === 0 ? (
        <Empty icon={Award} text="No internal marks published for this semester yet." />
      ) : (
        <div className="space-y-3">
          {rows.map(r => {
            const pct = r.mark !== null && r.max_mark > 0 ? Math.round((r.mark / r.max_mark) * 100) : null
            return (
              <div key={r.code + r.name} className="glass-panel rounded-2xl p-4 border border-zinc-800/80 light:border-slate-200">
                <div className="flex items-start justify-between gap-4">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[11px] font-mono font-bold text-brand-400 bg-brand-950/50 border border-brand-800/40 px-2 py-0.5 rounded-md">{r.code}</span>
                      {r.type && <span className="text-[11px] font-semibold text-sky-400 bg-sky-950/50 border border-sky-800/40 px-2 py-0.5 rounded-md">{r.type}</span>}
                      {r.grade && <span className="text-[11px] font-bold text-emerald-400 bg-emerald-950/50 border border-emerald-800/40 px-2 py-0.5 rounded-md">{r.grade}</span>}
                    </div>
                    <h3 className="text-sm font-bold text-white light:text-slate-900 mt-2">{r.name}</h3>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="text-sm font-extrabold text-white light:text-slate-900 tabular-nums">
                      {r.mark !== null ? r.mark : '-'} / {r.max_mark || '-'}
                    </div>
                    {pct !== null && <div className="text-xs font-bold text-brand-400 tabular-nums">{pct}%</div>}
                  </div>
                </div>
                {pct !== null && (
                  <div className="mt-3 h-1.5 rounded-full bg-zinc-800 light:bg-slate-200 overflow-hidden">
                    <div className="h-full rounded-full bg-brand-500" style={{ width: `${Math.min(100, pct)}%` }} />
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

const UniversityView: React.FC = () => {
  const [position, setPosition] = useState<number | undefined>(undefined)
  const [data, setData] = useState<KtuResults | null>(null)
  const [semesters, setSemesters] = useState<KtuResults['semesters']>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError(null)
    etlabClient.getKtuResults(position)
      .then(r => {
        if (cancelled) return
        setData(r)
        if (r.semesters.length) setSemesters(r.semesters)
      })
      .catch(e => { if (!cancelled) setError(e instanceof Error ? e.message : String(e)) })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [position])

  const current = position ?? data?.sem_position

  return (
    <div className="space-y-4">
      {semesters.length > 0 && (
        <label className="block space-y-1.5">
          <span className="text-xs font-semibold text-zinc-400 light:text-slate-500">Semester</span>
          <select className={selectClass} value={current ?? ''} onChange={e => setPosition(Number(e.target.value))}>
            {semesters.map(s => <option key={s.position} value={s.position}>{s.name}</option>)}
          </select>
        </label>
      )}

      {loading ? (
        <Loading />
      ) : error || !data ? (
        <Empty icon={TrendingUp} text={error || 'No university results available.'} />
      ) : (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 p-2 rounded-2xl border border-brand-900/40 bg-brand-950/10 light:border-slate-200 light:bg-white">
            {[
              ['SGPA', fmt(data.sgpa, 2)],
              ['CGPA', fmt(data.cgpa, 2)],
              ['Earned credits', fmt(data.earned_credits)],
              ['Total credits', fmt(data.total_credits)]
            ].map(([label, value]) => (
              <div key={label} className="rounded-xl px-3.5 py-3 bg-zinc-900/60 border border-zinc-800/60 light:bg-slate-50 light:border-slate-200">
                <span className="text-[11px] font-semibold text-zinc-400 light:text-slate-500 block">{label}</span>
                <span className="text-lg font-extrabold text-white light:text-slate-900 tabular-nums">{value}</span>
              </div>
            ))}
          </div>

          {data.subjects.length === 0 ? (
            <Empty icon={GraduationCap} text="No university courses listed for this semester." />
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
              {data.subjects.map(s => (
                <div key={s.code + s.name} className="glass-panel rounded-2xl p-4 border border-zinc-800/80 light:border-slate-200 flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[11px] font-mono font-bold text-brand-400 bg-brand-950/50 border border-brand-800/40 px-2 py-0.5 rounded-md">{s.code}</span>
                      {s.credits !== null && <span className="text-[11px] font-semibold text-zinc-300 light:text-slate-600 bg-zinc-800/70 light:bg-slate-100 px-2 py-0.5 rounded-md">Credit {s.credits}</span>}
                      {s.status && <span className="text-[11px] font-semibold text-zinc-400 light:text-slate-500">{s.status}</span>}
                    </div>
                    <h3 className="text-sm font-bold text-white light:text-slate-900 mt-2">{s.name}</h3>
                    <p className="text-xs text-zinc-400 light:text-slate-500 mt-1.5">
                      {s.attendance && <>Attendance {s.attendance.present}/{s.attendance.total} ({s.attendance.percent}%) · </>}
                      Earned credits {fmt(s.earned_credits)}
                    </p>
                  </div>
                  <span className="shrink-0 w-11 h-11 rounded-full flex items-center justify-center text-sm font-extrabold bg-zinc-800/80 light:bg-slate-100 text-emerald-400 light:text-emerald-600">
                    {s.grade || '-'}
                  </span>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  )
}
