export type Role = 'patient' | 'doctor' | 'reception' | 'hospital_admin' | 'admin'
export type Triage = 'self_care' | 'doctor_soon' | 'doctor_today' | 'emergency'

export interface User {
  id: number
  email: string
  name: string
  role: Role
  age: number | null
  sex: string | null
  allergies: string | null
  conditions: string | null
  medications: string | null
  preferred_language: string
  consent_version: string | null
  research_consent: boolean
  registration_number: string | null
  specialization?: string | null
  photo_url?: string | null
  phone?: string | null
  needs_setup?: boolean
}

export interface Message {
  id: number
  role: 'patient' | 'assistant' | 'system'
  content: string
  created_at: string
}

export interface LabValue {
  name: string
  canonical: string | null
  value: number
  unit: string
  ref_low: number | null
  ref_high: number | null
  flag: 'low' | 'high' | 'normal'
  printed_flag: string | null
  confidence: 'high' | 'low'
  raw: string
}

export interface Report {
  id: number
  filename: string
  mime_type: string
  extraction_method: string
  lab_values: LabValue[]
  created_at: string
  extracted_text?: string
}

export interface RxItem {
  drug: string
  strength: string
  dose: string
  frequency: string
  duration: string
  instructions: string
}

export interface Prescription {
  id: number
  case_id: number
  author: 'ai' | 'doctor'
  diagnosis: string
  items: RxItem[]
  advice: string
  warnings: string[]
  model_version: string | null
  created_at: string
}

export interface AiAssessment {
  likely_condition?: string
  confidence?: string
  other_possibilities?: string[]
  explanation?: string
  self_care?: string[]
  prescription?: RxItem[]
  tests?: string[]
  see_doctor_if?: string[]
  follow_up?: string
  triage_level?: Triage
  doctor_required?: boolean
  doctor_required_reasons?: string[]
  safety_warnings?: string[]
}

export type CaseStatus = 'intake' | 'ai_assessed' | 'awaiting_review' | 'emergency' | 'reviewed'

export interface PatientCase {
  id: number
  status: CaseStatus
  triage_level: Triage | null
  final_response: string | null
  ai_assessment: AiAssessment | null
  consult_requested: boolean
  consult_room: string | null
  prescriptions: Prescription[]
  created_at: string
  submitted_at: string | null
  reviewed_at: string | null
  messages: Message[]
  reports: Report[]
}

export interface CaseListItem {
  id: number
  status: CaseStatus
  triage_level: Triage | null
  created_at: string
  submitted_at: string | null
  reviewed_at: string | null
  preview: string
}

export interface RedFlag {
  rule_id: string
  label: string
  level: Triage
  matched_text: string
  negated: boolean
}

export interface AiDraft {
  error?: string
  summary?: string
  history?: Record<string, string | string[]>
  differential?: { condition: string; likelihood: string; reasoning: string }[]
  missing_information?: string[]
  suggested_tests?: string[]
  suggested_plan?: string
  triage_level?: Triage
  red_flags_to_watch?: string[]
  patient_message_draft?: string
  abnormal_labs_noted?: string[]
}

export interface DoctorCase {
  id: number
  status: CaseStatus
  ai_assessment: AiAssessment | null
  consult_requested: boolean
  consult_room: string | null
  model_version: string | null
  prescriptions: Prescription[]
  triage_level: Triage | null
  red_flags: RedFlag[]
  ai_draft: AiDraft | null
  ai_triage_level: Triage | null
  review_decision: string | null
  doctor_triage_level: Triage | null
  doctor_diagnosis: string | null
  doctor_notes: string | null
  final_response: string | null
  created_at: string
  submitted_at: string | null
  reviewed_at: string | null
  patient: User
  messages: Message[]
  reports: Report[]
}

export interface QueueItem {
  id: number
  status: string
  consult_requested: boolean
  triage_level: Triage | null
  patient_name: string
  patient_age: number | null
  patient_sex: string | null
  chief_complaint: string
  red_flag_labels: string[]
  submitted_at: string | null
}

export interface Department {
  id: number
  code: string
  name: string
}

export interface Hospital {
  id: number
  name: string
  city: string
  address: string
  emergency_phone: string
  departments: Department[]
}

export interface DoctorPublic {
  id: number
  name: string
  specialization: string | null
  qualifications: string | null
  experience_years: number | null
  languages: string[]
  bio: string | null
  consultation_fee: number | null
  video_fee: number | null
  registration_number: string | null
  photo_url: string | null
  hospital: string | null
  department: string | null
}

export interface DoctorSlots extends DoctorPublic {
  id: number
  name: string
  specialization: string | null
  slots: string[]
  next_available: string | null
}

export interface RouteResult {
  department_code: string
  department_name: string
  triage_level: Triage
  reasons: string[]
  message: string | null
  department: { id: number; name: string } | null
  alternatives: { id: number; name: string }[]
  doctors: DoctorSlots[]
  hospital_emergency_phone?: string
}

export type ApptStatus = 'booked' | 'checked_in' | 'in_consultation' | 'completed' | 'cancelled' | 'no_show'

export interface Appointment {
  id: number
  start_at: string
  status: ApptStatus
  reason: string
  mode: 'in_person' | 'video'
  video_active: boolean
  video_room: string | null
  token: number | null
  room?: string | null
  source?: 'online' | 'walk_in' | 'phone'
  checked_in_at?: string | null
  queue: { now_serving: number | null; ahead: number } | null
  started_at: string | null
  completed_at: string | null
  diagnosis: string | null
  patient_advice: string | null
  prescription_id: number | null
  visit_notes?: string | null
  triage_level: Triage | null
  routing: (RouteResult & { rerouted_by?: string }) | null
  case_id: number | null
  hospital: { id: number; name: string }
  department: { id: number; name: string }
  doctor: { id: number; name: string; specialization: string | null; photo_url?: string | null }
  patient: { id: number; name: string; age: number | null; sex: string | null; allergies?: string | null; conditions?: string | null; medications?: string | null }
}

export interface AppNotification {
  id: number
  kind: string
  title: string
  body: string
  link: string | null
  read: boolean
  created_at: string
}

export interface TimelineItem {
  type: 'check' | 'visit' | 'rx' | 'report'
  id: string
  date: string | null
  title: string
  detail?: string | null
  result?: string | null
  by?: string | null
  triage?: Triage | null
  status?: string
  advice?: string | null
  valid?: boolean
  medicines?: string[]
  values?: number
  abnormal?: string[]
  link: string
}

export interface LabPoint { date: string; value: number; flag: 'high' | 'low' | 'normal'; ref_low: number | null; ref_high: number | null; report: string; case_id: number }
export interface LabSeries {
  key: string
  label: string
  unit: string
  points: LabPoint[]
  latest: LabPoint
  change: number | null
  direction: 'closer' | 'further' | 'back_in' | null
}

export interface Dose { id: number; plan_id: number; drug: string; dose: string; instructions: string; due_at: string; status: 'due' | 'taken' | 'skipped'; marked_at: string | null }
export interface MedPlanT {
  id: number; drug: string; dose: string; instructions: string; times: string[]; start_date: string; end_date: string
  days: number; active: boolean; prescription_id: number; total: number; past: number; taken: number; missed: number
  adherence: number | null; finished: boolean
}
export interface PlanSuggestion {
  index: number; drug: string; dose: string; instructions: string; frequency: string; duration: string
  as_needed: boolean; times: string[]; days: number; guessed: boolean; already: boolean
}
