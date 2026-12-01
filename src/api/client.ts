import { 
  Institute, 
  StudentProfile, 
  SubjectAttendance, 
  DayTimetable, 
  EvaluationsData, 
  DashboardData,
  AuthSession,
  Teacher,
  StudyMaterial,
  FeesData,
  ActivityPointsData,
  DutyLeave,
  DutyLeavesData,
  DutyLeaveSummary,
  DutyLeaveCredit,
  SurveyItem,
  SemesterOption,
  InternalResult,
  KtuResults,
  KtuSubjectResult,
  Course,
  CourseDetails,
  AcademicAnalysis
} from './types'
import { 
  FALLBACK_INSTITUTES, 
  DEMO_PROFILE, 
  DEMO_ATTENDANCE, 
  DEMO_EVALUATIONS, 
  DEMO_MONTH_TIMETABLE,
  DEMO_TEACHERS,
  DEMO_MATERIALS,
  DEMO_FEES,
  DEMO_ACTIVITY_POINTS,
  DEMO_DUTY_LEAVES,
  DEMO_SURVEYS,
  DEMO_SEMESTERS,
  DEMO_INTERNAL_RESULTS,
  DEMO_KTU_RESULTS,
  DEMO_COURSES,
  DEMO_COURSE_DETAILS,
  DEMO_ACADEMIC_ANALYSIS
} from './mockData'
import { parsePercent, parseNumber } from '../utils/format'
import {
  DEFAULT_ETLAB_API_ORIGIN,
  UPSTREAM_HEADER,
  EtlabUnavailableError,
  SessionExpiredError,
  emitEtlabStatus,
  etlabUrl,
  getApiOrigin,
  isOutageResponse,
  normalizeApiOrigin,
  setApiOrigin,
  shouldAcceptRotatedToken
} from './endpoints'
import { AttendanceRecord, mergeAttendanceIntoTimetable } from './attendanceMerge'

const API_BASE_URL = import.meta.env.VITE_API_URL || '/api/v1'

// --- Payload normalizers for results and duty leaves ---------------------------------------

/** "", "-" and null mean "not published"; anything else is parsed as a number. */
const numOrNull = (v: unknown): number | null => {
  if (v === null || v === undefined) return null
  if (typeof v === 'string' && (v.trim() === '' || v.trim() === '-')) return null
  const n = parseNumber(v, NaN)
  return Number.isFinite(n) ? n : null
}

const strOrNull = (v: unknown): string | null => {
  const s = v === null || v === undefined ? '' : String(v).trim()
  return s && s !== '-' ? s : null
}

/** ETLab sends dates as "2026-11-02T00:00:00+05:30"; keep the local calendar date. */
const ymd = (v: unknown): string => String(v || '').slice(0, 10)

function normalizeInternalResult(r: any): InternalResult {
  const code = String(r?.code || '').trim() || String(r?.subject || '').split(' - ')[0].trim()
  const name = String(r?.subject_name || '').trim() || String(r?.subject || '').split(' - ').slice(1).join(' - ').trim() || code
  return {
    code,
    name,
    type: strOrNull(r?.subject_type) || undefined,
    mark: numOrNull(r?.final_mark) ?? numOrNull(r?.mark) ?? numOrNull(r?.obtained_mark),
    max_mark: parseNumber(r?.max_mark, 0),
    grade: strOrNull(r?.grade) || undefined
  }
}

function parseFraction(v: unknown): { present: number; total: number } | null {
  const m = String(v || '').match(/(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)/)
  return m ? { present: Number(m[1]), total: Number(m[2]) } : null
}

function normalizeKtuResults(raw: any): KtuResults {
  const subjects: KtuSubjectResult[] = (Array.isArray(raw?.subjects) ? raw.subjects : []).map((s: any) => {
    const frac = parseFraction(s?.attendance)
    const percent = numOrNull(typeof s?.attendance_percent === 'string' ? s.attendance_percent.replace('%', '') : s?.attendance_percent)
    return {
      code: String(s?.code || '').trim(),
      name: String(s?.name || s?.subject_name || '').trim(),
      credits: numOrNull(s?.credits ?? s?.credit),
      earned_credits: numOrNull(s?.earned_credits),
      grade: strOrNull(s?.grade),
      status: strOrNull(s?.status),
      attendance: frac
        ? { ...frac, percent: percent ?? (frac.total > 0 ? Math.round((frac.present / frac.total) * 100) : 0) }
        : null
    }
  })
  const semesters = (Array.isArray(raw?.semesters) ? raw.semesters : [])
    .map((s: any) => ({ position: parseNumber(s?.position, NaN), name: String(s?.name || '').trim() }))
    .filter((s: { position: number }) => Number.isFinite(s.position))
  const position = parseNumber(raw?.sem_position, semesters[semesters.length - 1]?.position ?? 1)
  return {
    sem_position: position,
    semester: String(raw?.semester || '').trim() || `Semester ${position}`,
    semesters: semesters.length ? semesters : [{ position, name: String(raw?.semester || `Semester ${position}`) }],
    reg_no: strOrNull(raw?.reg_no) || undefined,
    // Zero means "not published" for these until ETLab publishes grades.
    sgpa: numOrNull(raw?.sgpa ?? raw?.gpa) || null,
    cgpa: numOrNull(raw?.cgpa) || null,
    earned_credits: numOrNull(raw?.earned_credits),
    total_credits: numOrNull(raw?.total_credits),
    subjects
  }
}

function normalizeDutyLeave(r: any, periods = 0): DutyLeave {
  const hours = (Array.isArray(r?.requested_hours) ? r.requested_hours : [])
    .map((h: any) => ({ date: ymd(h?.date), hour: parseNumber(h?.hour, NaN) }))
    .filter((h: { date: string; hour: number }) => h.date && Number.isFinite(h.hour))
  const days: string[] = (Array.isArray(r?.requested_days) ? r.requested_days : []).map(ymd).filter(Boolean)
  const start = ymd(r?.start_date || r?.from_date) || days[0] || ''
  const end = ymd(r?.end_date || r?.to_date) || days[days.length - 1] || start
  return {
    id: r?.id ?? `${start}-${r?.reason || ''}`,
    reason: strOrNull(r?.reason) || undefined,
    start_date: start,
    end_date: end,
    status: strOrNull(r?.status) || undefined,
    type: strOrNull(r?.type) || undefined,
    mode: strOrNull(r?.mode) || undefined,
    semester: strOrNull(r?.semester) || undefined,
    semester_id: numOrNull(r?.semester_id) ?? undefined,
    applied_date: strOrNull(r?.applied_date) || undefined,
    requested_days: days,
    requested_hours: hours,
    hours: hours.length || days.length * periods || parseNumber(r?.hours, 0)
  }
}

function normalizeDutyLeaveSummary(s: any): DutyLeaveSummary {
  return {
    total_requests: parseNumber(s?.total_requests, 0),
    pending_requests: parseNumber(s?.pending_requests, 0),
    approved_requests: parseNumber(s?.approved_requests, 0),
    rejected_requests: parseNumber(s?.rejected_requests, 0),
    requested_days: parseNumber(s?.requested_days, 0),
    requested_hours: parseNumber(s?.requested_hours, 0),
    attendance_added: parseNumber(s?.attendance_added, 0)
  }
}

function normalizeDutyLeaveOverview(raw: any): DutyLeavesData | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const periods = parseNumber(raw.periods, 0)
  const seen = new Set<string>()
  const requests: DutyLeave[] = []
  for (const sem of Array.isArray(raw.semesters) ? raw.semesters : []) {
    for (const r of Array.isArray(sem?.requests) ? sem.requests : []) {
      const dl = normalizeDutyLeave(r, periods)
      if (seen.has(String(dl.id))) continue
      seen.add(String(dl.id))
      requests.push(dl)
    }
  }
  requests.sort((a, b) => b.start_date.localeCompare(a.start_date))
  const credited: DutyLeaveCredit[] = (Array.isArray(raw.credited_hours) ? raw.credited_hours : []).map((c: any) => ({
    code: String(c?.code || '').trim(),
    display_code: strOrNull(c?.display_code) || undefined,
    subject: String(c?.subject || '').trim(),
    duty_leave_hours: parseNumber(c?.duty_leave_hours, 0),
    on_duty_hours: parseNumber(c?.on_duty_hours, 0)
  }))
  return {
    requests,
    summary: raw.summary ? normalizeDutyLeaveSummary(raw.summary) : null,
    credited
  }
}

class EtlabApiClient {
  private session: AuthSession | null = null
  private isDemoMode: boolean = false

  public static readonly CACHE_MAX_AGE_MS = 4 * 60 * 60 * 1000 // 4 hours in milliseconds

  constructor() {
    this.loadSession()
  }

  public isCacheFresh(cacheKey: string, maxAgeMs = EtlabApiClient.CACHE_MAX_AGE_MS): boolean {
    try {
      const timeStr = localStorage.getItem(`${cacheKey}_time`)
      if (!timeStr) return false
      const timestamp = parseInt(timeStr, 10)
      if (isNaN(timestamp)) return false
      return (Date.now() - timestamp) < maxAgeMs
    } catch {
      return false
    }
  }

  public setCache(cacheKey: string, data: any): void {
    try {
      const now = Date.now().toString()
      localStorage.setItem(cacheKey, JSON.stringify(data))
      localStorage.setItem(`${cacheKey}_time`, now)
      localStorage.setItem('etbridge_last_sync_time', now)
    } catch (e) {
      console.warn('Failed to save to localStorage:', e)
    }
  }

  public getCachedData<T>(cacheKey: string, allowStale = false): T | null {
    try {
      if (!allowStale && !this.isCacheFresh(cacheKey)) {
        return null // Stale: Older than 4 hours
      }
      const cached = localStorage.getItem(cacheKey)
      if (cached) {
        return JSON.parse(cached) as T
      }
    } catch {}
    return null
  }

  public getLastSyncTime(): number | null {
    try {
      const val = localStorage.getItem('etbridge_last_sync_time')
      return val ? parseInt(val, 10) : null
    } catch {
      return null
    }
  }

  public isSyncStale(maxAgeMs = EtlabApiClient.CACHE_MAX_AGE_MS): boolean {
    const last = this.getLastSyncTime()
    if (!last) return true
    return (Date.now() - last) >= maxAgeMs
  }

  public clearAllCache(): void {
    const keys = [
      'etbridge_cached_profile',
      'etbridge_cached_attendance',
      'etbridge_cached_timetable',
      'etbridge_cached_semester_timetable',
      'etbridge_cached_evaluations',
      'etbridge_cached_teachers',
      'etbridge_cached_materials',
      'etbridge_cached_fees',
      'etbridge_cached_activity_points',
      'etbridge_cached_courses',
      'etbridge_cached_analysis',
      'etbridge_cached_dutyleaves_v2',
      'etbridge_cached_surveys',
      'etbridge_cached_semesterlist',
      'etbridge_last_sync_time'
    ]
    keys.forEach(k => {
      try {
        localStorage.removeItem(k)
        localStorage.removeItem(`${k}_time`)
      } catch {}
    })
    try {
      for (let i = localStorage.length - 1; i >= 0; i--) {
        const k = localStorage.key(i)
        if (k && (k.startsWith('etbridge_cached_') || k.startsWith('etbridge_last_sync'))) {
          localStorage.removeItem(k)
        }
      }
    } catch {}
  }

  public clearAllData(): void {
    this.setSession(null)
    this.clearAllCache()
    try {
      for (let i = localStorage.length - 1; i >= 0; i--) {
        const k = localStorage.key(i)
        if (k && k.startsWith('etbridge_')) {
          localStorage.removeItem(k)
        }
      }
    } catch {}
  }

  private getEndpointUrl(endpoint: string): URL {
    const base = API_BASE_URL.startsWith('http')
      ? API_BASE_URL
      : `${typeof window !== 'undefined' ? window.location.origin : 'http://localhost'}${API_BASE_URL}`
    return new URL(`${base}${endpoint}`)
  }

  public loadSession(): AuthSession | null {
    try {
      const saved = localStorage.getItem('etbridge_session')
      if (saved) {
        this.session = JSON.parse(saved)
        this.isDemoMode = this.session?.token === 'demo-token'
        setApiOrigin(this.session?.apiOrigin)
        return this.session
      }
    } catch (e) {
      console.warn('Failed to parse saved session:', e)
    }
    return null
  }

  public setSession(session: AuthSession | null) {
    this.session = session
    this.isDemoMode = session?.token === 'demo-token'
    setApiOrigin(session?.apiOrigin)
    if (session) {
      localStorage.setItem('etbridge_session', JSON.stringify(session))
    } else {
      localStorage.removeItem('etbridge_session')
      this.clearAllCache()
    }
  }

  public getSession(): AuthSession | null {
    return this.session
  }

  public isAuthenticated(): boolean {
    return !!this.session?.token
  }

  public isDemo(): boolean {
    return this.isDemoMode
  }

  public setDemoSession(): AuthSession {
    const demoSession: AuthSession = {
      token: 'demo-token',
      instituteId: 'demo',
      instituteName: 'Engineering College (Demo)',
      username: 'DEMO_STUDENT',
      studentName: 'Arjun K. V.'
    }
    this.setSession(demoSession)
    return demoSession
  }

  /**
   * Every ETLab request goes through here. It
   * - routes to an institute-specific ETLab origin via our proxy when one is configured,
   * - adopts the fresher token ETLab sends in `X-Session-Token` (tokens expire after 3 days),
   * - turns outages (Render/Cloudflare 5xx pages) and expired sessions into clear errors and
   *   broadcasts them so the UI can show a banner.
   * Callers keep their own stale-cache fallbacks, so errors thrown here never wipe data.
   */
  private async apiFetch(input: string, init: RequestInit = {}): Promise<Response> {
    const headers = new Headers(init.headers)
    const origin = getApiOrigin()
    if (origin !== DEFAULT_ETLAB_API_ORIGIN) headers.set(UPSTREAM_HEADER, origin)
    const authHeader = headers.get('Authorization') || ''
    const sentToken = authHeader.replace(/^Bearer\s+/i, '').trim() || undefined

    let res: Response
    try {
      res = await fetch(input, { ...init, headers })
    } catch (err) {
      throw new Error("Couldn't reach ETLab. Check your internet connection and try again.")
    }

    if (isOutageResponse(res)) {
      emitEtlabStatus('unavailable')
      throw new EtlabUnavailableError(res.status)
    }

    const rotated = res.headers.get('X-Session-Token')?.trim()
    if (rotated && sentToken && this.session && this.session.token === sentToken &&
        shouldAcceptRotatedToken(rotated, sentToken)) {
      this.setSession({ ...this.session, token: rotated })
    }

    if (res.status === 401 && sentToken && !this.isDemoMode) {
      emitEtlabStatus('session_expired')
      throw new SessionExpiredError()
    }

    if (res.ok) emitEtlabStatus('ok')
    return res
  }

  /** The institute's ETLab API origin from the cached institute list, if ETLab publishes one. */
  private resolveInstituteOrigin(instituteId: string): string | undefined {
    const list = this.getCachedData<Institute[]>('etbridge_cached_institutes', true) || []
    const match = list.find(i => i.id === instituteId)
    return normalizeApiOrigin(match?.apiBaseUrl) || undefined
  }

  public getHeaders(): HeadersInit {
    const headers: Record<string, string> = {
      'Accept': 'application/json',
      'Content-Type': 'application/json'
    }

    if (this.session?.token) {
      headers['Authorization'] = `Bearer ${this.session.token}`
    }

    if (this.session?.instituteId) {
      headers['X-Institute-ID'] = this.session.instituteId
    }

    return headers
  }

  // --- 1. Institutes ---
  public async getInstitutes(): Promise<Institute[]> {
    try {
      const res = await this.apiFetch(`${API_BASE_URL}/institutes`, {
        cache: 'no-store'
      })
      if (res.ok) {
        const data = await res.json()
        if (Array.isArray(data) && data.length > 0) {
          this.setCache('etbridge_cached_institutes', data)
          return data
        }
      }
    } catch (err) {
      console.warn('Failed to fetch remote institutes, using fallback list:', err)
    }
    return FALLBACK_INSTITUTES
  }

  // --- 2. Login ---
  public async login(username: string, password: string, instituteId: string, instituteName?: string): Promise<AuthSession> {
    if (username.toLowerCase() === 'demo' && password.toLowerCase() === 'demo') {
      return this.setDemoSession()
    }

    const payload = {
      username: username.trim(),
      password,
      institute_id: instituteId
    }

    // Log in against the institute's own ETLab origin if ETLab publishes one.
    const apiOrigin = this.resolveInstituteOrigin(instituteId)
    setApiOrigin(apiOrigin)

    const res = await this.apiFetch(`${API_BASE_URL}/login`, {
      method: 'POST',
      headers: {
        'Accept': 'application/json',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(payload)
    })

    if (!res.ok) {
      const errText = await res.text().catch(() => '')
      let errMsg = `Server returned error HTTP ${res.status}`
      try {
        const errJson = JSON.parse(errText)
        if (errJson.error) errMsg = errJson.error
        else if (errJson.message) errMsg = errJson.message
      } catch {}
      throw new Error(errMsg)
    }

    const data = await res.json()
    if (!data.login || !data.token) {
      throw new Error(data.error || 'Invalid username or password.')
    }

    const studentPhoto = data.photo || data.image || data.student_photo || data.student?.photo || data.student?.image || undefined
    const session: AuthSession = {
      token: data.token,
      instituteId,
      instituteName: instituteName || instituteId.toUpperCase(),
      username: username.trim(),
      studentName: data.name || data.student?.name || username,
      studentPhoto,
      apiOrigin
    }

    this.setSession(session)
    return session
  }

  // --- 3. Profile & Today's Schedule ---
  public async getProfile(forceRefresh = false): Promise<StudentProfile> {
    if (this.isDemoMode) {
      return DEMO_PROFILE
    }

    const cacheKey = 'etbridge_cached_profile'
    if (!forceRefresh) {
      const cached = this.getCachedData<StudentProfile>(cacheKey)
      if (cached) return cached
    }

    try {
      const res = await this.apiFetch(`${API_BASE_URL}/profile`, {
        headers: this.getHeaders()
      })

      if (!res.ok) {
        throw new Error(`Failed to load profile (${res.status})`)
      }

      const raw: any = await res.json()
      const rawStudent = raw.student || {}
      const rawPhoto = raw.photo || raw.image || raw.student_photo || raw.profile_photo || raw.avatar || rawStudent.photo || rawStudent.image || rawStudent.student_photo || rawStudent.avatar || null

      const data: StudentProfile = {
        ...raw,
        photo: rawPhoto || raw.photo || undefined,
        attendance: {
          total_classes: parseNumber(raw.attendance?.total_classes ?? rawStudent.attendance?.total_classes),
          classes_attended: parseNumber(raw.attendance?.classes_attended ?? rawStudent.attendance?.classes_attended),
          percentage: parsePercent(raw.attendance?.percentage ?? rawStudent.attendance?.percentage)
        },
        timetable: Array.isArray(raw.timetable) ? raw.timetable : []
      }

      this.setCache(cacheKey, data)
      return data
    } catch (err) {
      const stale = this.getCachedData<StudentProfile>(cacheKey, true)
      if (stale) return stale
      throw err
    }
  }

  // --- 4. Subject Attendance ---
  public async getAttendance(semId?: number, forceRefresh = false): Promise<SubjectAttendance[]> {
    if (this.isDemoMode) {
      return DEMO_ATTENDANCE
    }

    // v2: rows carry leave/duty-leave hours and ETLab's split-course components.
    const cacheKey = semId ? `etbridge_cached_attendance_v2_${semId}` : 'etbridge_cached_attendance_v2'
    if (!forceRefresh) {
      const cached = this.getCachedData<SubjectAttendance[]>(cacheKey)
      if (cached) return cached
    }

    try {
      const url = this.getEndpointUrl('/attendancebysubject')
      if (semId) url.searchParams.set('sem_id', String(semId))

      const res = await this.apiFetch(url.toString(), {
        headers: this.getHeaders()
      })

      if (!res.ok) {
        throw new Error(`Failed to load attendance (${res.status})`)
      }

      const rawList: any[] = await res.json()
      const data: SubjectAttendance[] = (Array.isArray(rawList) ? rawList : []).map(sub => ({
        ...sub,
        class_attended: parseNumber(sub.class_attended),
        total_classes: parseNumber(sub.total_classes),
        percentage: parsePercent(sub.percentage),
        attendance_target: parseNumber(sub.attendance_target, 75),
        can_miss_hours: parseNumber(sub.can_miss_hours, 0),
        must_attend_hours: parseNumber(sub.must_attend_hours, 0),
        absent_hours: parseNumber(sub.absent_hours, 0),
        leave_hours: parseNumber(sub.leave_hours, 0),
        duty_leave_hours: parseNumber(sub.duty_leave_hours, 0),
        is_split_aggregate: sub.is_split_aggregate === true || sub.is_split_aggregate === 1 || sub.is_split_aggregate === '1' || sub.is_split_aggregate === 'true',
        split_components: Array.isArray(sub.split_components)
          ? sub.split_components.map((c: any) => ({
              ...c,
              code: String(c?.code ?? ''),
              subject: String(c?.subject ?? ''),
              class_attended: parseNumber(c?.class_attended),
              total_classes: parseNumber(c?.total_classes),
              percentage: parsePercent(c?.percentage)
            }))
          : undefined
      }))

      this.setCache(cacheKey, data)
      return data
    } catch (err) {
      const stale = this.getCachedData<SubjectAttendance[]>(cacheKey, true)
      if (stale) return stale
      throw err
    }
  }

  // --- 5. Monthly Timetable (scheduled timetable + actual attendance records) ---
  public async getMonthlyTimetable(monthStr?: string, forceRefresh = false): Promise<DayTimetable[]> {
    if (this.isDemoMode) {
      return DEMO_MONTH_TIMETABLE
    }

    const now = new Date()
    const month = monthStr || `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
    // v2: entries now carry ETLab's attendance records merged in (see attendanceMerge.ts).
    const cacheKey = `etbridge_cached_timetable_v2_${month}`

    if (!forceRefresh) {
      const cached = this.getCachedData<DayTimetable[]>(cacheKey)
      if (cached) return cached
    }

    try {
      const [year, mon] = month.split('-').map(Number)
      const [ttRes, attendance] = await Promise.all([
        this.apiFetch(`${API_BASE_URL}/timetablenew?month=${month}`, { headers: this.getHeaders() }),
        this.getAttendanceByDay(year, mon)
      ])

      if (ttRes.ok) {
        const data = await ttRes.json()
        const scheduled: DayTimetable[] = Array.isArray(data?.timetable) ? data.timetable : []
        // Without the attendance records we'd show scheduled subjects as if they were the ones
        // marked, so only cache a merged result.
        const timetable = attendance ? mergeAttendanceIntoTimetable(scheduled, attendance) : scheduled
        if (attendance) this.setCache(cacheKey, timetable)
        else {
          const stale = this.getCachedData<DayTimetable[]>(cacheKey, true)
          if (stale) return stale
        }
        return timetable
      }
    } catch (err) {
      console.warn('Failed to load monthly timetable, using cached fallback:', err)
    }

    const cached = this.getCachedData<DayTimetable[]>(cacheKey, true)
    if (cached) return cached
    return []
  }

  /**
   * POST /attendancebyday → { days: { 'YYYY-MM-DD': AttendanceRecord[] }, monthly_summary, … }.
   * This is what ETLab's own calendar uses: the subject actually taught each marked hour and
   * how it was marked. Returns null when unavailable.
   */
  private async getAttendanceByDay(year: number, month: number): Promise<Record<string, AttendanceRecord[]> | null> {
    try {
      const res = await this.apiFetch(`${API_BASE_URL}/attendancebyday`, {
        method: 'POST',
        headers: this.getHeaders(),
        body: JSON.stringify({ month, year })
      })
      if (!res.ok) return null
      const data = await res.json()
      return data?.days && typeof data.days === 'object' && !Array.isArray(data.days) ? data.days : {}
    } catch (err) {
      console.warn('Failed to load attendance by day:', err)
      return null
    }
  }

  // --- 5b. Semester Timetable (Multi-Month Aggregation) ---
  public async getSemesterTimetable(forceRefresh = false): Promise<DayTimetable[]> {
    if (this.isDemoMode) {
      return DEMO_MONTH_TIMETABLE
    }

    const cacheKey = 'etbridge_cached_semester_timetable_v2'
    if (!forceRefresh) {
      const cached = this.getCachedData<DayTimetable[]>(cacheKey)
      if (cached) return cached
    }

    const now = new Date()
    const currentYear = now.getFullYear()
    const currentMonth = now.getMonth() + 1 // 1-12

    // Fetch current month and preceding months of semester
    const monthsToFetch: string[] = []
    // KTU semesters span ~4.5 months, so five months covers the whole current semester.
    for (let i = 0; i < 5; i++) {
      let m = currentMonth - i
      let y = currentYear
      if (m <= 0) {
        m += 12
        y -= 1
      }
      monthsToFetch.push(`${y}-${String(m).padStart(2, '0')}`)
    }

    try {
      const results = await Promise.allSettled(
        monthsToFetch.map(m => this.getMonthlyTimetable(m, forceRefresh))
      )

      const mergedMap = new Map<string, DayTimetable>()
      results.forEach(res => {
        if (res.status === 'fulfilled' && Array.isArray(res.value)) {
          res.value.forEach(day => {
            if (day && day.date) {
              mergedMap.set(day.date, day)
            }
          })
        }
      })

      const combined = Array.from(mergedMap.values()).sort((a, b) => b.date.localeCompare(a.date))
      if (combined.length > 0) {
        this.setCache(cacheKey, combined)
        return combined
      }
    } catch (err) {
      console.warn('Failed to fetch semester timetable:', err)
    }

    const cached = this.getCachedData<DayTimetable[]>(cacheKey, true)
    if (cached) return cached
    return []
  }

  // --- 6. Evaluations & Marks ---
  public async getEvaluations(semId?: number, forceRefresh = false): Promise<EvaluationsData> {
    if (this.isDemoMode) {
      return DEMO_EVALUATIONS
    }

    const cacheKey = semId ? `etbridge_cached_evaluations_${semId}` : 'etbridge_cached_evaluations'
    if (!forceRefresh) {
      const cached = this.getCachedData<EvaluationsData>(cacheKey)
      if (cached) return cached
    }

    const url = this.getEndpointUrl('/evaluations')
    if (semId) url.searchParams.set('sem_id', String(semId))

    try {
      const res = await this.apiFetch(url.toString(), {
        headers: this.getHeaders()
      })

      if (res.ok) {
        const data: EvaluationsData = await res.json()
        this.setCache(cacheKey, data)
        return data
      }
    } catch (err) {
      console.warn('Failed to load evaluations:', err)
    }

    const cached = this.getCachedData<EvaluationsData>(cacheKey, true)
    if (cached) return cached
    return { login: true, series_exams: [], assignments: [] }
  }

  // --- 6b. Upload & Delete Assignment ---
  public async uploadAssignment(assignmentId: number | string, file: File): Promise<void> {
    if (this.isDemoMode) {
      // Mock upload delay
      await new Promise(r => setTimeout(r, 600))
      return
    }

    const formData = new FormData()
    formData.append('file', file)

    const headers: Record<string, string> = {}
    if (this.session?.token) {
      headers['Authorization'] = `Bearer ${this.session.token}`
    }
    if (this.session?.instituteId) {
      headers['X-Institute-ID'] = this.session.instituteId
    }

    const res = await this.apiFetch(`${API_BASE_URL}/uploadassignment/${assignmentId}`, {
      method: 'POST',
      headers,
      body: formData
    })

    if (!res.ok) {
      throw new Error(`Upload failed with server status ${res.status}`)
    }
  }

  public async deleteAssignment(assignmentId: number | string): Promise<void> {
    if (this.isDemoMode) {
      await new Promise(r => setTimeout(r, 400))
      return
    }

    const res = await this.apiFetch(`${API_BASE_URL}/deleteassignment`, {
      method: 'POST',
      headers: this.getHeaders(),
      body: JSON.stringify({ assignment_id: assignmentId })
    })

    if (!res.ok) {
      throw new Error(`Delete submission failed with status ${res.status}`)
    }
  }

  // --- 7. Teachers / Faculty Directory ---
  public async getTeachers(forceRefresh = false): Promise<Teacher[]> {
    if (this.isDemoMode) {
      return DEMO_TEACHERS
    }

    const cacheKey = 'etbridge_cached_teachers'
    if (!forceRefresh) {
      const cached = this.getCachedData<Teacher[]>(cacheKey)
      if (cached) return cached
    }

    try {
      const res = await this.apiFetch(`${API_BASE_URL}/teachers`, {
        headers: this.getHeaders()
      })
      if (res.ok) {
        const data: Teacher[] = await res.json()
        this.setCache(cacheKey, data)
        return data
      }
    } catch (err) {
      console.warn('Failed to load teachers:', err)
    }

    const cached = this.getCachedData<Teacher[]>(cacheKey, true)
    if (cached) return cached
    return DEMO_TEACHERS
  }

  // --- 8. Study Materials & Notes ---
  public async getStudyMaterials(forceRefresh = false): Promise<StudyMaterial[]> {
    if (this.isDemoMode) {
      return DEMO_MATERIALS
    }

    const cacheKey = 'etbridge_cached_materials'
    if (!forceRefresh) {
      const cached = this.getCachedData<StudyMaterial[]>(cacheKey)
      if (cached) return cached
    }

    try {
      const res = await this.apiFetch(`${API_BASE_URL}/studymaterials`, {
        headers: this.getHeaders()
      })
      if (res.ok) {
        const raw: any[] = await res.json()
        const data: StudyMaterial[] = (Array.isArray(raw) ? raw : []).map(m => ({
          ...m,
          link: m.file_name ? (m.file_name.startsWith('http') ? m.file_name : etlabUrl(m.file_name)) : '#'
        }))
        this.setCache(cacheKey, data)
        return data
      }
    } catch (err) {
      console.warn('Failed to load study materials:', err)
    }

    const cached = this.getCachedData<StudyMaterial[]>(cacheKey, true)
    if (cached) return cached
    return []
  }

  // --- 9. Fees & Dues ---
  public async getFees(forceRefresh = false): Promise<FeesData> {
    if (this.isDemoMode) {
      return DEMO_FEES
    }

    const cacheKey = 'etbridge_cached_fees'
    if (!forceRefresh) {
      const cached = this.getCachedData<FeesData>(cacheKey)
      if (cached) return cached
    }

    try {
      const res = await this.apiFetch(`${API_BASE_URL}/fees`, {
        headers: this.getHeaders()
      })
      if (res.ok) {
        const data: FeesData = await res.json()
        this.setCache(cacheKey, data)
        return data
      }
    } catch (err) {
      console.warn('Failed to load fees:', err)
    }

    const cached = this.getCachedData<FeesData>(cacheKey, true)
    if (cached) return cached
    return DEMO_FEES
  }

  // --- 10. KTU Activity Points ---
  public async getActivityPoints(forceRefresh = false): Promise<ActivityPointsData> {
    if (this.isDemoMode) {
      return DEMO_ACTIVITY_POINTS
    }

    const cacheKey = 'etbridge_cached_activity_points'
    if (!forceRefresh) {
      const cached = this.getCachedData<ActivityPointsData>(cacheKey)
      if (cached) return cached
    }

    try {
      const res = await this.apiFetch(`${API_BASE_URL}/activitypoints/legacy`, {
        headers: this.getHeaders()
      })
      if (res.ok) {
        const data: ActivityPointsData = await res.json()
        this.setCache(cacheKey, data)
        return data
      }
    } catch (err) {
      console.warn('Failed to load activity points:', err)
    }

    const cached = this.getCachedData<ActivityPointsData>(cacheKey, true)
    if (cached) return cached
    return DEMO_ACTIVITY_POINTS
  }

  // --- 11. Duty Leaves ---
  /**
   * /dutyleaves/overview gives the requests plus ETLab's own summary and the hours credited to
   * each subject; /dutyleaves (requests only) is the fallback.
   */
  public async getDutyLeaves(forceRefresh = false): Promise<DutyLeavesData> {
    if (this.isDemoMode) {
      return DEMO_DUTY_LEAVES
    }

    const cacheKey = 'etbridge_cached_dutyleaves_v2'
    if (!forceRefresh) {
      const cached = this.getCachedData<DutyLeavesData>(cacheKey)
      if (cached) return cached
    }

    try {
      const res = await this.apiFetch(`${API_BASE_URL}/dutyleaves/overview`, {
        headers: this.getHeaders()
      })
      if (res.ok) {
        const data = normalizeDutyLeaveOverview(await res.json())
        if (data) {
          this.setCache(cacheKey, data)
          return data
        }
      }
    } catch (err) {
      console.warn('Failed to load duty leave overview:', err)
    }

    try {
      const res = await this.apiFetch(`${API_BASE_URL}/dutyleaves`, {
        headers: this.getHeaders()
      })
      if (res.ok) {
        const raw = await res.json()
        const data: DutyLeavesData = {
          requests: (Array.isArray(raw) ? raw : []).map(r => normalizeDutyLeave(r)),
          summary: null,
          credited: []
        }
        this.setCache(cacheKey, data)
        return data
      }
    } catch (err) {
      console.warn('Failed to load duty leaves:', err)
    }

    const cached = this.getCachedData<DutyLeavesData>(cacheKey, true)
    if (cached) return cached
    return { requests: [], summary: null, credited: [] }
  }

  // --- 12. Surveys ---
  public async getSurveys(forceRefresh = false): Promise<SurveyItem[]> {
    if (this.isDemoMode) {
      return DEMO_SURVEYS
    }

    const cacheKey = 'etbridge_cached_surveys'
    if (!forceRefresh) {
      const cached = this.getCachedData<SurveyItem[]>(cacheKey)
      if (cached) return cached
    }

    try {
      const res = await this.apiFetch(`${API_BASE_URL}/surveys`, {
        headers: this.getHeaders()
      })
      if (res.ok) {
        const data = await res.json()
        const list = Array.isArray(data) ? data : []
        this.setCache(cacheKey, list)
        return list
      }
    } catch (err) {
      console.warn('Failed to load surveys:', err)
    }

    const cached = this.getCachedData<SurveyItem[]>(cacheKey, true)
    if (cached) return cached
    return []
  }

  // --- 13. Results (Internals + University) ---
  /** Semesters the student has been enrolled in (ids for /resultinternal and /evaluations). */
  public async getSemesterList(forceRefresh = false): Promise<SemesterOption[]> {
    if (this.isDemoMode) return DEMO_SEMESTERS

    const cacheKey = 'etbridge_cached_semesterlist'
    if (!forceRefresh) {
      const cached = this.getCachedData<SemesterOption[]>(cacheKey)
      if (cached) return cached
    }

    try {
      const res = await this.apiFetch(`${API_BASE_URL}/semesterlist`, { headers: this.getHeaders() })
      if (res.ok) {
        const raw = await res.json()
        const list: SemesterOption[] = (Array.isArray(raw) ? raw : [])
          .map((s: any) => ({ id: parseNumber(s?.id, NaN), name: String(s?.name || '').trim() }))
          .filter(s => Number.isFinite(s.id))
          .map(s => ({ ...s, name: s.name || `Semester ${s.id}` }))
        this.setCache(cacheKey, list)
        return list
      }
    } catch (err) {
      console.warn('Failed to load semester list:', err)
    }

    return this.getCachedData<SemesterOption[]>(cacheKey, true) || []
  }

  /** ETLab's "Internals" results for one semester (omit semId for the current one). */
  public async getInternalResults(semId?: number, forceRefresh = false): Promise<InternalResult[]> {
    if (this.isDemoMode) return DEMO_INTERNAL_RESULTS[semId ?? DEMO_SEMESTERS[DEMO_SEMESTERS.length - 1].id] || []

    const cacheKey = `etbridge_cached_resultinternal_${semId ?? 0}`
    if (!forceRefresh) {
      const cached = this.getCachedData<InternalResult[]>(cacheKey)
      if (cached) return cached
    }

    const url = this.getEndpointUrl('/resultinternal')
    if (semId) url.searchParams.set('sem_id', String(semId))

    try {
      const res = await this.apiFetch(url.toString(), { headers: this.getHeaders() })
      if (res.ok) {
        const raw = await res.json()
        const list = (Array.isArray(raw) ? raw : []).map(normalizeInternalResult)
        this.setCache(cacheKey, list)
        return list
      }
    } catch (err) {
      console.warn('Failed to load internal results:', err)
    }

    const cached = this.getCachedData<InternalResult[]>(cacheKey, true)
    if (cached) return cached
    throw new Error("Couldn't load internal marks from ETLab.")
  }

  /** ETLab's "University" (KTU) results for a semester position (1-based; omit for the current one). */
  public async getKtuResults(semPosition?: number, forceRefresh = false): Promise<KtuResults> {
    if (this.isDemoMode) {
      const pos = semPosition ?? DEMO_KTU_RESULTS[DEMO_KTU_RESULTS.length - 1].sem_position
      return DEMO_KTU_RESULTS.find(r => r.sem_position === pos) || DEMO_KTU_RESULTS[0]
    }

    const cacheKey = `etbridge_cached_ktu_${semPosition ?? 0}`
    if (!forceRefresh) {
      const cached = this.getCachedData<KtuResults>(cacheKey)
      if (cached) return cached
    }

    const url = this.getEndpointUrl('/resultsuniversity/ktu')
    if (semPosition) url.searchParams.set('sem_position', String(semPosition))

    try {
      const res = await this.apiFetch(url.toString(), { headers: this.getHeaders() })
      if (res.ok) {
        const data = normalizeKtuResults(await res.json())
        this.setCache(cacheKey, data)
        return data
      }
    } catch (err) {
      console.warn('Failed to load university results:', err)
    }

    const cached = this.getCachedData<KtuResults>(cacheKey, true)
    if (cached) return cached
    throw new Error("Couldn't load university results from ETLab.")
  }

  // --- 14. Dashboard Notices ---
  public async getDashboard(): Promise<DashboardData> {
    if (this.isDemoMode) {
      return {
        notices: DEMO_PROFILE.notices || [],
        circulars: DEMO_PROFILE.circulars || []
      }
    }

    try {
      const res = await this.apiFetch(`${API_BASE_URL}/dashboard`, {
        headers: this.getHeaders()
      })
      if (res.ok) {
        return await res.json()
      }
    } catch (err) {
      console.warn('Failed to fetch dashboard notices:', err)
    }

    return { notices: [], circulars: [] }
  }

  // --- 15. Courses & Syllabus ---
  public async getCourses(forceRefresh = false): Promise<Course[]> {
    if (this.isDemoMode) {
      return DEMO_COURSES
    }

    const cacheKey = 'etbridge_cached_courses'
    if (!forceRefresh) {
      const cached = this.getCachedData<Course[]>(cacheKey)
      if (cached) return cached
    }

    try {
      const res = await this.apiFetch(`${API_BASE_URL}/subjects`, {
        headers: this.getHeaders()
      })
      if (res.ok) {
        const raw: any[] = await res.json()
        const data: Course[] = (Array.isArray(raw) ? raw : []).map(c => ({
          ...c,
          atten_per: parsePercent(c.atten_per),
          credits: parseNumber(c.credits)
        }))
        this.setCache(cacheKey, data)
        return data
      }
    } catch (err) {
      console.warn('Failed to load courses from API:', err)
    }

    const cached = this.getCachedData<Course[]>(cacheKey, true)
    if (cached) return cached
    return DEMO_COURSES
  }

  public async getCourseDetails(courseId: number | string): Promise<CourseDetails> {
    if (this.isDemoMode || !this.session?.token) {
      return DEMO_COURSE_DETAILS[courseId] || {
        id: courseId,
        name: 'Course Details',
        code: 'COURSE',
        syllabus: [
          { id: 1, module: 1, topic: 'Fundamental Principles and Overview', covered: true, hours: 3 },
          { id: 2, module: 2, topic: 'Core Theoretical Framework and Analysis', covered: true, hours: 4 },
          { id: 3, module: 3, topic: 'Advanced Applications and Problem Solving', covered: false, hours: 4 },
          { id: 4, module: 4, topic: 'Design Methodology and Practical Synthesis', covered: false, hours: 3 }
        ],
        outcomes: [
          { id: 1, code: 'CO1', description: 'Understand basic foundational principles.', bloom_level: 'Understand (Level 2)' },
          { id: 2, code: 'CO2', description: 'Apply concepts to real-world engineering problems.', bloom_level: 'Apply (Level 3)' },
          { id: 3, code: 'CO3', description: 'Analyze complex scenarios and evaluate designs.', bloom_level: 'Analyze (Level 4)' }
        ],
        execution: [
          { id: 1, date: '2026-09-10', hour: 1, topic: 'Introduction & Course Syllabus discussion', status: 'conducted' },
          { id: 2, date: '2026-09-15', hour: 2, topic: 'Foundational concepts and principles', status: 'conducted' }
        ],
        source_books: [
          { id: 1, title: 'Standard Engineering Reference', author: 'Prescribed Faculty Author', publisher: 'Academic Press', is_reference: false }
        ]
      }
    }

    try {
      // Try to fetch syllabus from ETLab
      const res = await this.apiFetch(`${API_BASE_URL}/syllabus/${courseId}`, {
        headers: this.getHeaders()
      })
      if (res.ok) {
        const raw = await res.json()
        const syllabus = Array.isArray(raw.topics) ? raw.topics : []
        const fallback = DEMO_COURSE_DETAILS[courseId]
        return {
          id: courseId,
          name: raw.subject || 'Course',
          code: raw.code || '',
          syllabus,
          outcomes: fallback?.outcomes || [
            { id: 1, code: 'CO1', description: 'Apply concepts to solve core problems.', bloom_level: 'Apply' },
            { id: 2, code: 'CO2', description: 'Analyze engineering scenarios accurately.', bloom_level: 'Analyze' }
          ],
          execution: fallback?.execution || [],
          source_books: fallback?.source_books || []
        }
      }
    } catch (err) {
      console.warn('Failed to load course details from API:', err)
    }

    return DEMO_COURSE_DETAILS[courseId] || {
      id: courseId,
      name: 'Course Details',
      code: '',
      syllabus: []
    }
  }

  // --- 16. Academic Analysis ---
  public async getAcademicAnalysis(forceRefresh = false): Promise<AcademicAnalysis> {
    if (this.isDemoMode) {
      return DEMO_ACADEMIC_ANALYSIS
    }

    const cacheKey = 'etbridge_cached_analysis'
    if (!forceRefresh) {
      const cached = this.getCachedData<AcademicAnalysis>(cacheKey)
      if (cached) return cached
    }

    try {
      const res = await this.apiFetch(`${API_BASE_URL}/academicanalysis`, {
        headers: this.getHeaders()
      })
      if (res.ok) {
        const data: AcademicAnalysis = await res.json()
        // If API didn't compute courses_at_risk, populate from subjects / attendance
        if (!data.courses_at_risk || data.courses_at_risk.length === 0) {
          const risks: any[] = []
          if (Array.isArray(data.semesters)) {
            data.semesters.forEach(sem => {
              if (Array.isArray(sem.subjects)) {
                sem.subjects.forEach(sub => {
                  const att = sub.attendance?.percent ?? 100
                  let evalAvg = 0
                  if (Array.isArray(sub.evaluations) && sub.evaluations.length > 0) {
                    const totalMarks = sub.evaluations.reduce((acc: number, ev: any) => acc + (ev.mark || 0), 0)
                    const maxMarks = sub.evaluations.reduce((acc: number, ev: any) => acc + (ev.maximum_mark || 40), 0)
                    evalAvg = maxMarks > 0 ? Math.round((totalMarks / maxMarks) * 100) : 0
                  }
                  if (att < 75 || (evalAvg > 0 && evalAvg < 40)) {
                    risks.push({
                      code: sub.code || 'COURSE',
                      name: sub.subject_name || sub.subject_full_name || sub.code,
                      semester: sem.semester,
                      attendance_per: att,
                      evaluation_avg: evalAvg,
                      risk_level: att < 68 ? 4 : att < 75 ? 3 : 2
                    })
                  }
                })
              }
            })
          }
          data.courses_at_risk = risks.length > 0 ? risks : DEMO_ACADEMIC_ANALYSIS.courses_at_risk
        }
        this.setCache(cacheKey, data)
        return data
      }
    } catch (err) {
      console.warn('Failed to load academic analysis:', err)
    }

    const cached = this.getCachedData<AcademicAnalysis>(cacheKey, true)
    if (cached) return cached
    return DEMO_ACADEMIC_ANALYSIS
  }
}

export const etlabClient = new EtlabApiClient()
