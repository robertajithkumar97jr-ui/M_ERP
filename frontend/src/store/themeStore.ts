import { create } from 'zustand'

interface ThemeState {
  dark: boolean
  toggleDark: () => void
}

const initDark = localStorage.getItem('merp-theme') === 'dark'
if (initDark) document.documentElement.classList.add('dark')

export const useThemeStore = create<ThemeState>(set => ({
  dark: initDark,
  toggleDark: () =>
    set(state => {
      const next = !state.dark
      document.documentElement.classList.toggle('dark', next)
      localStorage.setItem('merp-theme', next ? 'dark' : 'light')
      return { dark: next }
    }),
}))
