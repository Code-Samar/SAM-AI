import { FrontDesk, QueueDisplay, ReceptionPatients, TokenSlip } from './pages/Reception'
import { HAHospital, HAOverview, HATeam } from './pages/HospitalAdmin'
import { SymptomCheckPage } from './pages/SymptomCheck'
import { Component, StrictMode, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { AuthProvider, useAuth } from './auth'
import { Layout } from './components'
import { AdminPage } from './pages/AdminPage'
import { AdminAudit, AdminHospitals, AdminOverview, AdminUsers } from './pages/AdminPages'
import { LoginPage, RegisterPage, homeFor, ForgotPage, InvitePage, ResetPage, PhoneLoginPage, ClaimPage } from './pages/AuthPages'
import { LabTrendsPage, MedicinesPage, TimelinePage } from './pages/RecordsPages'
import { LangProvider } from './i18n'
import { LiveProvider } from './live'
import { AvailabilityPage, DoctorCasePage, DoctorQueue } from './pages/DoctorPages'
import { DoctorToday, OpdSchedule, VisitPage } from './pages/OpdPages'
import { HospitalBooking } from './pages/HospitalPages'
import { PrescriptionPage } from './pages/PrescriptionPage'
import { LandingPage, PrivacyPage } from './pages/Landing'
import { DoctorProfilePage } from './pages/ProfilePage'
import { CasePage, ConsultationsPage, PatientHome } from './pages/PatientPages'
import { AccountPage } from './pages/AccountPage'
import type { Role } from './types'
import '@fontsource/mukta/400.css'
import '@fontsource/mukta/500.css'
import '@fontsource/mukta/600.css'
import '@fontsource/mukta/700.css'
import '@fontsource/mukta/800.css'
import './index.css'
import './records.css'

class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null }
  static getDerivedStateFromError(error: Error) {
    return { error }
  }
  render() {
    if (this.state.error)
      return (
        <div className="container card">
          <h2>Something went wrong</h2>
          <p className="muted">Please reload the page. If you have an emergency, call 112 or 108.</p>
          <button className="btn primary" onClick={() => window.location.reload()}>Reload</button>
        </div>
      )
    return this.props.children
  }
}

function Guard({ roles, children }: { roles: Role[]; children: ReactNode }) {
  const { user, loading } = useAuth()
  if (loading) return <p className="container muted">Loading…</p>
  if (!user) return <Navigate to="/login" replace />
  if (!roles.includes(user.role)) return <Navigate to={homeFor(user)} replace />
  if (user.needs_setup) return <Navigate to="/claim" replace />
  return <>{children}</>
}

function Home() {
  const { user, loading } = useAuth()
  if (loading) return null
  return user ? <Navigate to={homeFor(user)} replace /> : <LandingPage />
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <AuthProvider>
        <LangProvider>
        <LiveProvider>
        <Layout>
          <ErrorBoundary>
          <Routes>
            <Route path="/" element={<Home />} />
            <Route path="/login" element={<LoginPage />} />
            <Route path="/privacy" element={<PrivacyPage />} />
            <Route path="/register" element={<RegisterPage />} />
            <Route path="/login/phone" element={<PhoneLoginPage />} />
            <Route path="/claim" element={<ClaimPage />} />
            <Route path="/patient/timeline" element={<Guard roles={['patient']}><TimelinePage /></Guard>} />
            <Route path="/patient/labs" element={<Guard roles={['patient']}><LabTrendsPage /></Guard>} />
            <Route path="/patient/medicines" element={<Guard roles={['patient']}><MedicinesPage /></Guard>} />
            <Route path="/patient" element={<Guard roles={['patient']}><PatientHome /></Guard>} />
            <Route path="/patient/check" element={<Guard roles={['patient']}><SymptomCheckPage /></Guard>} />
            <Route path="/patient/consultations" element={<Guard roles={['patient']}><ConsultationsPage /></Guard>} />
            <Route path="/patient/cases/:id" element={<Guard roles={['patient']}><CasePage /></Guard>} />
            <Route path="/account" element={<Guard roles={['patient']}><AccountPage /></Guard>} />
            <Route path="/doctor" element={<Guard roles={['doctor', 'admin']}><DoctorQueue /></Guard>} />
            <Route path="/doctor/cases/:id" element={<Guard roles={['doctor', 'admin']}><DoctorCasePage /></Guard>} />
            <Route path="/admin" element={<Guard roles={['admin']}><AdminOverview /></Guard>} />
            <Route path="/admin/hospitals" element={<Guard roles={['admin']}><AdminHospitals /></Guard>} />
            <Route path="/admin/doctors" element={<Guard roles={['admin']}><AdminUsers kind="doctors" /></Guard>} />
            <Route path="/admin/staff" element={<Guard roles={['admin']}><AdminUsers kind="staff" /></Guard>} />
            <Route path="/admin/patients" element={<Guard roles={['admin']}><AdminUsers kind="patients" /></Guard>} />
            <Route path="/admin/safety" element={<Guard roles={['admin']}><AdminPage /></Guard>} />
            <Route path="/admin/audit" element={<Guard roles={['admin']}><AdminAudit /></Guard>} />
            <Route path="/hospital" element={<Guard roles={['patient']}><HospitalBooking /></Guard>} />
            <Route path="/hadmin" element={<Guard roles={['hospital_admin']}><HAOverview /></Guard>} />
            <Route path="/hadmin/team" element={<Guard roles={['hospital_admin']}><HATeam /></Guard>} />
            <Route path="/hadmin/hospital" element={<Guard roles={['hospital_admin']}><HAHospital /></Guard>} />
            <Route path="/admin/team" element={<Guard roles={['admin']}><HATeam /></Guard>} />
            <Route path="/forgot" element={<ForgotPage />} />
            <Route path="/reset/:token" element={<ResetPage />} />
            <Route path="/invite/:token" element={<InvitePage />} />
            <Route path="/reception" element={<Guard roles={['reception', 'hospital_admin', 'admin']}><FrontDesk /></Guard>} />
            <Route path="/reception/patients" element={<Guard roles={['reception', 'hospital_admin', 'admin']}><ReceptionPatients /></Guard>} />
            <Route path="/reception/display" element={<Guard roles={['reception', 'hospital_admin', 'admin']}><QueueDisplay /></Guard>} />
            <Route path="/reception/slip/:id" element={<Guard roles={['reception', 'hospital_admin', 'admin']}><TokenSlip /></Guard>} />
            <Route path="/doctor/availability" element={<Guard roles={['doctor']}><AvailabilityPage /></Guard>} />
            <Route path="/doctor/profile" element={<Guard roles={['doctor']}><DoctorProfilePage /></Guard>} />
            <Route path="/doctor/today" element={<Guard roles={['doctor']}><DoctorToday /></Guard>} />
            <Route path="/doctor/appointments" element={<Guard roles={['doctor']}><OpdSchedule /></Guard>} />
            <Route path="/doctor/visits/:id" element={<Guard roles={['doctor']}><VisitPage /></Guard>} />
            <Route path="/prescriptions/:id" element={<Guard roles={['patient', 'doctor', 'admin']}><PrescriptionPage /></Guard>} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
          </ErrorBoundary>
        </Layout>
        </LiveProvider>
        </LangProvider>
      </AuthProvider>
    </BrowserRouter>
  </StrictMode>,
)
