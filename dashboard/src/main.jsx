import React from 'react'
import ReactDOM from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import App from './App.jsx'
import './styles/tailwind.css'
import './styles/tokens.css'
import './styles/app.css'

// alerts.widget persists Übersicht zoom to localStorage/html.style.zoom; reset before widgets load.
try { localStorage.removeItem('vibeZoom') } catch { /* ignore storage errors */ }
document.documentElement.style.removeProperty('zoom')

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter><App /></BrowserRouter>
    </QueryClientProvider>
  </React.StrictMode>
)
