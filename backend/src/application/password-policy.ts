/** At least 10 characters, a Unicode letter and a digit, and not the username. */
export function validatePassword(password: string, username?: string): void {
  if (
    !password ||
    password.length < 10 ||
    !/\p{L}/u.test(password) ||
    !/\d/.test(password) ||
    (username && password.toLowerCase() === username.toLowerCase())
  ) {
    throw new Error('PASSWORD_TOO_WEAK');
  }
}
