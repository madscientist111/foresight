import { createBrowserRouter } from 'react-router'
import { FullPageSpinner } from './components/full-page-spinner'
import { RequireHr } from './components/require-hr'
import { RequireSession } from './components/require-session'

// Screens load lazily (one chunk each); the guards and the shell are in the main bundle. The
// root route only supplies the spinner shown while the first lazy screen loads.
export const router = createBrowserRouter([
  {
    HydrateFallback: FullPageSpinner,
    children: [
      {
        path: '/sign-in',
        lazy: async () => ({ Component: (await import('./routes/sign-in')).SignInPage }),
      },
      {
        path: '/choose-company',
        lazy: async () => ({
          Component: (await import('./routes/choose-company')).ChooseCompanyPage,
        }),
      },
      {
        Component: RequireSession,
        children: [
          {
            index: true,
            lazy: async () => ({ Component: (await import('./routes/home')).HomePage }),
          },
          {
            Component: RequireHr,
            children: [
              {
                path: '/today',
                lazy: async () => ({ Component: (await import('./routes/today')).TodayPage }),
              },
              {
                path: '/people',
                lazy: async () => ({ Component: (await import('./routes/people')).PeoplePage }),
              },
              {
                path: '/people/new',
                lazy: async () => ({ Component: (await import('./routes/new-hire')).NewHirePage }),
              },
              {
                path: '/people/:id',
                lazy: async () => ({
                  Component: (await import('./routes/people/employee')).EmployeePage,
                }),
              },
              {
                path: '/rules',
                lazy: async () => ({ Component: (await import('./routes/rules')).RulesPage }),
              },
              {
                path: '/rules/new',
                lazy: async () => ({
                  Component: (await import('./routes/rules/editor')).RuleEditorPage,
                }),
              },
              {
                path: '/rules/:id',
                lazy: async () => ({
                  Component: (await import('./routes/rules/editor')).RuleEditorPage,
                }),
              },
              {
                path: '/setup',
                lazy: async () => ({ Component: (await import('./routes/setup')).SetupPage }),
              },
              {
                path: '/_gallery',
                lazy: async () => ({ Component: (await import('./routes/gallery')).GalleryPage }),
              },
            ],
          },
          {
            path: '/me',
            lazy: async () => ({ Component: (await import('./routes/me')).MyPoliciesPage }),
          },
          {
            path: '*',
            lazy: async () => ({ Component: (await import('./routes/not-found')).NotFoundPage }),
          },
        ],
      },
    ],
  },
])
