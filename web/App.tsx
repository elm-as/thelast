import { useEffect, useState } from 'react'
import { Navigate, RouterProvider, createBrowserRouter } from 'react-router'
import { SESSION_LOST, api, forgetAll } from './api.ts'
import { Layout } from './components/Layout.tsx'
import { ChaptersScreen } from './screens/ChaptersScreen.tsx'
import { CourseScreen } from './screens/CourseScreen.tsx'
import { CourseForm } from './screens/CourseForm.tsx'
import { CoursesScreen } from './screens/CoursesScreen.tsx'
import { DocScreen } from './screens/DocScreen.tsx'
import { Entrance } from './screens/Entrance.tsx'
import { InstallScreen } from './screens/InstallScreen.tsx'
import { MicScreen } from './screens/MicScreen.tsx'
import { AttemptScreen, RetryScreen } from './screens/AttemptScreen.tsx'
import { PointScreen } from './screens/PointScreen.tsx'
import { ReciteScreen } from './screens/ReciteScreen.tsx'
import { ReviewScreen } from './screens/ReviewScreen.tsx'
import { SectionScreen } from './screens/SectionScreen.tsx'
import { SettingsScreen } from './screens/SettingsScreen.tsx'
import { TextScreen } from './screens/TextScreen.tsx'
import { TrashScreen } from './screens/TrashScreen.tsx'

const router = createBrowserRouter([
  {
    element: <Layout />,
    children: [
      { path: '/', element: <CoursesScreen /> },
      { path: '/cours/nouveau', element: <CourseForm /> },
      { path: '/cours/:id', element: <CourseScreen /> },
      { path: '/cours/:id/chapitres', element: <ChaptersScreen /> },
      { path: '/cours/:id/modifier', element: <CourseForm /> },
      { path: '/cours/:id/document/:docId', element: <DocScreen /> },
      { path: '/cours/:id/document/:docId/texte', element: <TextScreen /> },
      { path: '/cours/:id/partie/:sectionId/point/:pointId', element: <PointScreen /> },
      { path: '/cours/:id/partie/:sectionId', element: <SectionScreen /> },
      { path: '/cours/:id/partie/:sectionId/reciter', element: <ReciteScreen /> },
      { path: '/recitations/:id', element: <AttemptScreen /> },
      { path: '/recitations/:id/reprise', element: <RetryScreen /> },
      { path: '/reviser', element: <ReviewScreen /> },
      { path: '/micro', element: <MicScreen /> },
      { path: '/reglages', element: <SettingsScreen /> },
      { path: '/corbeille', element: <TrashScreen /> },
      { path: '/installer', element: <InstallScreen /> },
      { path: '*', element: <Navigate to="/" replace /> },
    ],
  },
])

export function App() {
  const [open, setOpen] = useState<boolean | null>(null)

  useEffect(() => {
    // Hors connexion, on laisse entrer : l'interface dira elle-même ce qui ne charge pas.
    api<{ open: boolean }>('/session').then((session) => setOpen(session.open), () => setOpen(true))
    const close = () => {
      forgetAll()
      setOpen(false)
    }
    window.addEventListener(SESSION_LOST, close)
    return () => window.removeEventListener(SESSION_LOST, close)
  }, [])

  if (open === null) return <div className="splash" />
  return open ? <RouterProvider router={router} /> : <Entrance onOpen={() => setOpen(true)} />
}
