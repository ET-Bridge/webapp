import React, { useState } from 'react'
import { useAuth } from '../context/AuthContext'
import { SubjectAttendance, TimetablePeriod, DayTimetable } from '../api/types'
import { parsePercent, parseNumber, formatPercent, formatIndianDate } from '../utils/format'
import { calculateSubjectProjection } from '../utils/attendance'
import { BunkBadge } from './BunkBadge'
import { 
  X, 
  Calendar, 
  Clock, 
  User, 
  CheckCircle2, 
  XCircle, 
  ShieldAlert, 
  AlertTriangle,
  BookOpen,
  Filter,
  CheckCircle,
  TrendingUp,
  Layers,
  Zap
} from 'lucide-react'

interface SubjectAttendanceModalProps {
  subject: SubjectAttendance | null
  timetableHistory: DayTimetable[]
  onClose: () => void
}

interface ClassRecord {
  date: string
  day: string
  hour: number
  subject_name?: string
  subject_code?: string
  teacher_name?: string
  attendance_status: string
  statusType: 'present' | 'absent' | 'duty_leave' | 'suspended' | 'other'
  covered_topics?: string[]
  change?: string
  regular_subject?: string
  in_place_of?: string
}

export const SubjectAttendanceModal: React.FC<SubjectAttendanceModalProps> = ({
  subject,
  timetableHistory,
  onClose
}) => {
  const { timetable, pendingDutyLeaves, dutyLeaveCredits } = useAuth()
  const [filterMode, setFilterMode] = useState<'absent' | 'present' | 'all' | 'upcoming'>('absent')

  if (!subject) return null

  const percentage = parsePercent(subject.percentage, 0)
  const attended = parseNumber(subject.class_attended, 0)
  const total = parseNumber(subject.total_classes, 0)
  const absentHours = parseNumber(subject.absent_hours, Math.max(0, total - attended))
  const target = parseNumber(subject.attendance_target, 75)
  const canMiss = parseNumber(subject.can_miss_hours, 0)
  const mustAttend = parseNumber(subject.must_attend_hours, 0)

  // Duty-leave hours ETLab credited to this course (split aggregates sum their components).
  const ownCodes = new Set(
    [subject.code, subject.display_code, ...(subject.split_components || []).flatMap(c => [c.code, c.display_code])]
      .map(c => (c || '').replace(/\s*\(.*\)\s*$/, '').replace(/[^a-zA-Z0-9]/g, '').toUpperCase())
      .filter(Boolean)
  )
  const creditedDlHours = dutyLeaveCredits
    .filter(c => ownCodes.has(c.code.replace(/[^a-zA-Z0-9]/g, '').toUpperCase()))
    .reduce((acc, c) => acc + c.duty_leave_hours + c.on_duty_hours, 0)

  // Use either timetableHistory or timetable fallback
  const effectiveHistory = Array.isArray(timetableHistory) && timetableHistory.length > 0 
    ? timetableHistory 
    : (timetable || [])

  // Calculate projected stats with pending duty leaves
  const proj = calculateSubjectProjection(subject, pendingDutyLeaves, effectiveHistory, target)

  // Standard period times (approx)
  const periodTimes: Record<number, string> = {
    1: '09:00 - 09:55 AM',
    2: '09:55 - 10:50 AM',
    3: '11:05 - 12:00 PM',
    4: '12:00 - 12:55 PM',
    5: '01:45 - 02:40 PM',
    6: '02:40 - 03:35 PM'
  }

  // Normalization helpers
  const cleanCode = (val?: string) => (val || '').replace(/[^a-zA-Z0-9]/g, '').toUpperCase().trim()

  const normalizeSubject = (val?: string) =>
    (val || '')
      .toLowerCase()
      .replace(/&/g, ' and ')
      .replace(/[^a-z0-9]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()

  const normalizeStatus = (status?: string): 'present' | 'absent' | 'duty_leave' | 'suspended' | 'other' => {
    const s = (status || '').toLowerCase().trim()
    if (s === 'present' || s === 'p' || s.includes('present')) return 'present'
    if (s === 'absent' || s === 'a' || s.includes('absent')) return 'absent'
    if (s === 'duty_leave' || s === 'duty leave' || s.includes('duty') || s === 'dl') return 'duty_leave'
    if (s === 'suspended' || s.includes('suspend') || s.includes('holiday')) return 'suspended'
    return 'other'
  }

  const isSubjectMatch = (
    targetCode: string,
    targetName: string,
    pCode: string,
    pName: string,
    pRegularName: string
  ) => {
    // 1. Direct code equality or prefix/substring match
    if (targetCode && pCode) {
      if (targetCode === pCode) return true
      if (targetCode.length >= 4 && pCode.length >= 4) {
        if (targetCode.includes(pCode) || pCode.includes(targetCode)) return true
      }
      // If both have different distinct 5+ char codes (e.g. CST305 vs CSL331), do NOT match
      if (targetCode.length >= 5 && pCode.length >= 5 && targetCode !== pCode) {
        if (targetName && pRegularName && (targetName === pRegularName || pRegularName.includes(targetName))) {
          return true
        }
        return false
      }
    }

    // 2. Title matching (when code is missing or matched by title)
    if (targetName && pName) {
      if (targetName === pName) return true
      if (!pCode || !targetCode) {
        if (targetName.length > 5 && pName.length > 5) {
          if (targetName.includes(pName) || pName.includes(targetName)) return true
        }
      }
      // Word token overlap (only when codes are not contradictory)
      if (!targetCode || !pCode || targetCode === pCode) {
        const tWords = targetName.split(' ').filter(w => w.length > 2)
        const pWords = pName.split(' ').filter(w => w.length > 2)
        if (tWords.length > 0 && pWords.length > 0) {
          const matchCount = tWords.filter(w => pWords.includes(w)).length
          if (matchCount / Math.max(tWords.length, pWords.length) >= 0.7) return true
        }
      }
    }

    // 3. Substitution replacement match
    if (targetName && pRegularName) {
      if (targetName === pRegularName) return true
      if (targetName.includes(pRegularName) || pRegularName.includes(targetName)) return true
    }

    return false
  }

  const targetCode = cleanCode(subject.code || subject.display_code)
  const targetName = normalizeSubject(subject.subject)

  const allRecords: ClassRecord[] = []
  effectiveHistory.forEach(dayEntry => {
    if (Array.isArray(dayEntry.sub)) {
      dayEntry.sub.forEach(p => {
        const pCode = cleanCode(p.subject_code)
        const pName = normalizeSubject(p.subject)
        const pRegularName = normalizeSubject(p.regular_subject)

        if (isSubjectMatch(targetCode, targetName, pCode, pName, pRegularName)) {
          const statusType = normalizeStatus(p.attendance_status)
          allRecords.push({
            date: dayEntry.date,
            day: dayEntry.day,
            hour: p.hour,
            subject_name: p.subject,
            subject_code: p.subject_code,
            teacher_name: p.teacher_name || subject.teacher_name,
            attendance_status: p.attendance_status || 'not_marked',
            statusType,
            covered_topics: p.covered_topics || [],
            change: p.change,
            regular_subject: p.regular_subject,
            in_place_of: p.in_place_of
          })
        }
      })
    }
  })

  // Sort descending by date, then by hour
  allRecords.sort((a, b) => {
    const dComp = b.date.localeCompare(a.date)
    if (dComp !== 0) return dComp
    return b.hour - a.hour
  })

  const now = new Date()
  const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`

  // Strictly separate conducted past/today history from upcoming/scheduled classes
  const historyRecords = allRecords.filter(
    r => r.date <= todayStr && r.attendance_status !== 'not_marked' && r.attendance_status !== 'scheduled'
  )
  const upcomingRecords = allRecords.filter(
    r => r.date > todayStr || (r.date === todayStr && (r.attendance_status === 'not_marked' || r.attendance_status === 'scheduled'))
  )

  // Separate absent vs present vs duty leave strictly from past history
  const absentRecords = historyRecords.filter(r => r.statusType === 'absent')
  const presentRecords = historyRecords.filter(r => r.statusType === 'present')
  const dutyLeaveRecords = historyRecords.filter(r => r.statusType === 'duty_leave')

  const displayedRecords =
    filterMode === 'absent' ? absentRecords :
    filterMode === 'present' ? presentRecords :
    filterMode === 'upcoming' ? upcomingRecords :
    historyRecords

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/80 backdrop-blur-sm animate-in fade-in">
      <div className="bg-zinc-900 dark:bg-zinc-900 light:bg-white border border-zinc-800 dark:border-zinc-800 light:border-slate-200 rounded-3xl w-full max-w-2xl max-h-[90vh] flex flex-col shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="p-4 sm:p-6 border-b border-zinc-800/80 dark:border-zinc-800/80 light:border-slate-200 flex items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 flex-wrap mb-1.5">
              <span className="font-mono text-xs font-bold text-brand-400 bg-brand-950/70 dark:bg-brand-950/70 light:bg-brand-50 border border-brand-800/40 px-2 py-0.5 rounded">
                {subject.code || subject.display_code}
              </span>
              <span className="text-[10px] font-semibold text-zinc-400 dark:text-zinc-400 light:text-slate-600 bg-zinc-800/80 dark:bg-zinc-800/80 light:bg-slate-100 px-2 py-0.5 rounded border border-zinc-700/60 dark:border-zinc-700/60 light:border-slate-300">
                {subject.subject_type || 'Theory'}
              </span>
            </div>

            <h3 className="text-base md:text-lg font-extrabold text-white dark:text-white light:text-slate-900 leading-snug">
              {subject.subject}
            </h3>

            <p className="text-xs text-zinc-400 dark:text-zinc-400 light:text-slate-600 mt-1 flex items-center gap-1.5">
              <User className="w-3.5 h-3.5 text-zinc-500" />
              <span>{subject.teacher_name}</span>
            </p>
          </div>

          <button
            onClick={onClose}
            className="p-2 rounded-xl text-zinc-400 hover:text-white hover:bg-zinc-800 transition-colors shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Content Body */}
        <div className="p-4 sm:p-6 overflow-y-auto space-y-4 sm:space-y-5">
          {/* Summary Card with Bunk Badge & Metrics */}
          <div className="p-4 md:p-5 rounded-2xl bg-zinc-950/60 dark:bg-zinc-950/60 light:bg-slate-50 border border-zinc-800/80 dark:border-zinc-800/80 light:border-slate-200 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-500">Current Attendance</span>
                <div className="flex items-baseline gap-2 mt-0.5 flex-wrap">
                  <span className="text-3xl font-black text-white dark:text-white light:text-slate-900">
                    {formatPercent(percentage)}%
                  </span>
                  <span className="text-xs font-semibold text-zinc-400">
                    ({attended} of {total} classes attended)
                  </span>
                  {proj.pendingDlHours > 0 && (
                    <span className="inline-flex items-center gap-1 text-xs font-bold text-amber-300 bg-amber-950/80 border border-amber-800/70 px-2.5 py-0.5 rounded-full shadow-sm">
                      <Zap className="w-3.5 h-3.5 text-amber-400" />
                      <span>Projected: {formatPercent(proj.projectedPercentage)}% (+{proj.pendingDlHours}h DL)</span>
                    </span>
                  )}
                </div>
              </div>

              <div className="text-left sm:text-right">
                <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-500">Total Absents</span>
                <p className="text-xl font-black text-rose-400 mt-0.5">
                  {absentHours} {absentHours === 1 ? 'hour' : 'hours'} missed
                </p>
                {creditedDlHours > 0 && (
                  <p className="text-[11px] font-semibold text-sky-400 mt-0.5">
                    {creditedDlHours} duty-leave {creditedDlHours === 1 ? 'hour' : 'hours'} credited by ETLab
                  </p>
                )}
              </div>
            </div>

            {/* Bunk Allowance Indicator */}
            <div className="pt-2 border-t border-zinc-800/60 dark:border-zinc-800/60 light:border-slate-200">
              <BunkBadge
                percentage={percentage}
                canMiss={canMiss}
                mustAttend={mustAttend}
                projectedCanMiss={proj.projectedCanMiss}
                projectedMustAttend={proj.projectedMustAttend}
                pendingDlHours={proj.pendingDlHours}
                projectedSafe={proj.isProjectedSafe}
                target={target}
                size="md"
              />
            </div>
          </div>

          {/* Filter Navigation: Segmented Control (Grid-based, Zero Scroll Glitch) */}
          <div className="space-y-2">
            <div className={`w-full p-1 rounded-2xl bg-zinc-950/80 dark:bg-zinc-950/80 light:bg-slate-100 border border-zinc-800/80 dark:border-zinc-800/80 light:border-slate-300 grid ${
              upcomingRecords.length > 0 ? 'grid-cols-4' : 'grid-cols-3'
            } gap-1 text-center`}>
              <button
                type="button"
                onClick={() => setFilterMode('absent')}
                className={`flex items-center justify-center gap-1 sm:gap-1.5 py-2 px-1 sm:px-2 rounded-xl text-[11px] sm:text-xs font-bold transition-all truncate ${
                  filterMode === 'absent'
                    ? 'bg-rose-600 text-white shadow-sm'
                    : 'text-zinc-400 dark:text-zinc-400 light:text-slate-600 hover:text-white hover:bg-zinc-900/60'
                }`}
              >
                <XCircle className="w-3.5 h-3.5 shrink-0 hidden xs:inline" />
                <span className="truncate">Absent ({absentRecords.length})</span>
              </button>

              <button
                type="button"
                onClick={() => setFilterMode('present')}
                className={`flex items-center justify-center gap-1 sm:gap-1.5 py-2 px-1 sm:px-2 rounded-xl text-[11px] sm:text-xs font-bold transition-all truncate ${
                  filterMode === 'present'
                    ? 'bg-emerald-600 text-white shadow-sm'
                    : 'text-zinc-400 dark:text-zinc-400 light:text-slate-600 hover:text-white hover:bg-zinc-900/60'
                }`}
              >
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0 hidden xs:inline" />
                <span className="truncate">Attended ({presentRecords.length})</span>
              </button>

              <button
                type="button"
                onClick={() => setFilterMode('all')}
                className={`flex items-center justify-center gap-1 sm:gap-1.5 py-2 px-1 sm:px-2 rounded-xl text-[11px] sm:text-xs font-bold transition-all truncate ${
                  filterMode === 'all'
                    ? 'bg-brand-600 text-white shadow-sm'
                    : 'text-zinc-400 dark:text-zinc-400 light:text-slate-600 hover:text-white hover:bg-zinc-900/60'
                }`}
              >
                <span className="truncate">History ({historyRecords.length})</span>
              </button>

              {upcomingRecords.length > 0 && (
                <button
                  type="button"
                  onClick={() => setFilterMode('upcoming')}
                  className={`flex items-center justify-center gap-1 sm:gap-1.5 py-2 px-1 sm:px-2 rounded-xl text-[11px] sm:text-xs font-bold transition-all truncate ${
                    filterMode === 'upcoming'
                      ? 'bg-zinc-700 text-white shadow-sm'
                      : 'text-zinc-400 dark:text-zinc-400 light:text-slate-600 hover:text-white hover:bg-zinc-900/60'
                  }`}
                >
                  <Clock className="w-3.5 h-3.5 shrink-0 hidden xs:inline" />
                  <span className="truncate">Upcoming ({upcomingRecords.length})</span>
                </button>
              )}
            </div>

            {historyRecords.length > 0 && historyRecords.length < total && (
              <p className="text-[11px] text-zinc-500 dark:text-zinc-500 light:text-slate-500 px-1">
                Showing {historyRecords.length} recorded class sessions from recent timetable entries ({attended} of {total} total semester classes attended).
              </p>
            )}
          </div>

          {/* Records Timeline List */}
          <div className="space-y-3">
            {displayedRecords.length > 0 ? (
              displayedRecords.map((record, idx) => {
                const isAbsent = record.attendance_status === 'absent'
                const isPresent = record.attendance_status === 'present'
                const timeSlot = periodTimes[record.hour] || `Hour ${record.hour}`

                const matchingPendingDL = isAbsent && pendingDutyLeaves.find(p => {
                  if (p.reconciled) return false
                  if (p.date !== record.date) return false
                  // Check if this specific hour was toggled/claimed for duty leave
                  if (Array.isArray(p.selectedHours) && p.selectedHours.length > 0) {
                    if (!p.selectedHours.includes(record.hour)) return false
                  }
                  if (p.subject_code) {
                    return cleanCode(p.subject_code) === cleanCode(subject.code || subject.display_code)
                  }
                  return true
                })

                // Format friendly Indian date (e.g. "Thu, 24 Oct 2026")
                const formattedDate = formatIndianDate(record.date, 'day-short')

                return (
                  <div
                    key={`${record.date}-${record.hour}-${idx}`}
                    className={`p-4 rounded-2xl border transition-all ${
                      isAbsent
                        ? 'bg-rose-950/25 dark:bg-rose-950/25 light:bg-rose-50 border-rose-800/40 dark:border-rose-800/40 light:border-rose-200'
                        : 'bg-zinc-950/50 dark:bg-zinc-950/50 light:bg-slate-50 border-zinc-800/70 dark:border-zinc-800/70 light:border-slate-200'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        {/* Date and Hour */}
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-xs font-extrabold text-white dark:text-white light:text-slate-900 flex items-center gap-1.5">
                            <Calendar className="w-3.5 h-3.5 text-brand-400" />
                            <span>{formattedDate}</span>
                          </span>

                          <span className="text-[11px] font-mono text-zinc-400 dark:text-zinc-400 light:text-slate-500 flex items-center gap-1">
                            <Clock className="w-3 h-3 text-zinc-500" />
                            <span>Hour {record.hour} ({timeSlot})</span>
                          </span>
                        </div>

                        {record.teacher_name && (
                          <p className="text-[11px] text-zinc-400 dark:text-zinc-400 light:text-slate-600 mt-1 flex items-center gap-1.5 flex-wrap">
                            <span>Faculty: <strong className="text-zinc-300 dark:text-zinc-300 light:text-slate-800 font-semibold">{record.teacher_name}</strong></span>
                            {record.teacher_name !== subject.teacher_name && !record.change && !record.in_place_of && (
                              <span className="text-[10px] text-zinc-500 italic">(Hour instructor)</span>
                            )}
                          </p>
                        )}
                      </div>

                      {/* Status Tag */}
                      <span className={`text-[10px] font-bold uppercase px-2.5 py-1 rounded-full border shrink-0 ${
                        isAbsent
                          ? 'bg-rose-950/80 border-rose-700 text-rose-300'
                          : isPresent
                          ? 'bg-emerald-950/80 border-emerald-700 text-emerald-300'
                          : 'bg-zinc-800 border-zinc-700 text-zinc-400'
                      }`}>
                        {record.date > todayStr ? 'Scheduled' : record.attendance_status}
                      </span>
                    </div>

                    {/* Self-Reported Duty Leave Indicator */}
                    {matchingPendingDL && (
                      <div className="mt-2.5 pt-2 border-t border-zinc-800/60 dark:border-zinc-800/60 light:border-slate-200">
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-bold bg-amber-500/15 border border-amber-500/40 text-amber-300">
                          <Clock className="w-3 h-3 text-amber-400" />
                          <span>Self-Reported Duty Leave: {matchingPendingDL.reason} (Hour {record.hour}, pending faculty entry)</span>
                        </span>
                      </div>
                    )}

                    {/* Substitution indicator */}
                    {(record.change === 'substitution' || record.regular_subject || record.in_place_of) && (
                      <div className="mt-2.5 pt-2 border-t border-zinc-800/60 dark:border-zinc-800/60 light:border-slate-200 flex flex-wrap items-center gap-2">
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase bg-amber-500/15 border border-amber-500/40 text-amber-400 dark:text-amber-300 light:text-amber-800 flex items-center gap-1">
                          <Layers className="w-3 h-3" />
                          <span>Substitution</span>
                        </span>
                        {record.regular_subject && (
                          <span className="text-[11px] text-zinc-400 dark:text-zinc-400 light:text-slate-600">
                            was: <strong className="text-zinc-300 dark:text-zinc-200 light:text-slate-800">{record.regular_subject}</strong>
                          </span>
                        )}
                        {record.in_place_of && (
                          <span className="text-[11px] text-zinc-400 dark:text-zinc-400 light:text-slate-600">
                            (in place of <strong className="text-zinc-300 dark:text-zinc-200 light:text-slate-800">{record.in_place_of}</strong>)
                          </span>
                        )}
                        {record.subject_name && record.subject_name !== subject.subject && (
                          <span className="text-[11px] text-amber-400/90 font-medium">
                            • Held: {record.subject_name}
                          </span>
                        )}
                      </div>
                    )}

                    {/* Covered Topics in this Session */}
                    {record.covered_topics && record.covered_topics.length > 0 ? (
                      <div className="mt-3 pt-2.5 border-t border-zinc-800/60 dark:border-zinc-800/60 light:border-slate-200">
                        <span className={`text-[10px] font-bold uppercase tracking-wider block mb-1 ${
                          isAbsent ? 'text-rose-400' : 'text-emerald-400'
                        }`}>
                          {isAbsent ? 'Topics Missed:' : 'Topics Covered:'}
                        </span>
                        <ul className="space-y-1 text-xs text-zinc-300 dark:text-zinc-300 light:text-slate-700">
                          {record.covered_topics.map((topic, tIdx) => (
                            <li key={tIdx} className="flex items-start gap-1.5 leading-snug">
                              <span className="text-brand-400 font-bold">•</span>
                              <span>{topic}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    ) : (
                      <div className="mt-2 text-[10px] text-zinc-500 dark:text-zinc-500 light:text-slate-400 italic">
                        Topics not logged for this hour
                      </div>
                    )}
                  </div>
                )
              })
            ) : (
              <div className="py-12 text-center text-zinc-500 glass-panel rounded-2xl border border-zinc-800/80 dark:border-zinc-800/80 light:border-slate-200 p-4">
                {filterMode === 'absent' && absentHours === 0 ? (
                  <>
                    <CheckCircle2 className="w-8 h-8 mx-auto mb-2 text-emerald-400" />
                    <p className="text-xs font-semibold text-white dark:text-white light:text-slate-900">Zero Absences Recorded</p>
                    <p className="text-[11px] text-zinc-400 dark:text-zinc-400 light:text-slate-600 mt-0.5">
                      Congratulations! You have 100% attendance in all conducted sessions for this course.
                    </p>
                  </>
                ) : filterMode === 'absent' && absentHours > 0 ? (
                  <>
                    <AlertTriangle className="w-8 h-8 mx-auto mb-2 text-amber-400" />
                    <p className="text-xs font-semibold text-white dark:text-white light:text-slate-900">
                      {absentHours} {absentHours === 1 ? 'Absence' : 'Absences'} in Official Register
                    </p>
                    <p className="text-[11px] text-zinc-400 dark:text-zinc-400 light:text-slate-600 mt-1 max-w-md mx-auto leading-relaxed">
                      Daily hour-by-hour logs for earlier sessions have not been published in the timetable portal by department faculty, but are factored into your official percentage above.
                    </p>
                  </>
                ) : (
                  <>
                    <BookOpen className="w-8 h-8 mx-auto mb-2 opacity-50 text-brand-400" />
                    <p className="text-xs font-semibold text-white dark:text-white light:text-slate-900">No {filterMode} sessions found</p>
                    <p className="text-[11px] text-zinc-400 dark:text-zinc-400 light:text-slate-600 mt-0.5">
                      No matching records found in the timetable log for this filter.
                    </p>
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
