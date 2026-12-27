// Preferences are optional in privacy-restricted browsers and third-party frames.
export function readPreference(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

export function savePreference(key: string, value: string): void {
  try {
    localStorage.setItem(key, value)
  } catch {
    // Navigation and controls must still work if persistence is unavailable.
  }
}
