import { RouterProvider, createBrowserRouter } from 'react-router'
import { HomePage } from './routes/home'

// Every path renders the placeholder until real screens arrive; the API answers unknown /api paths.
const router = createBrowserRouter([
  { path: '/', element: <HomePage /> },
  { path: '*', element: <HomePage /> },
])

export const App = () => <RouterProvider router={router} />
