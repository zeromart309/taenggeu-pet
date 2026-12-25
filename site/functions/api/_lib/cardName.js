// A nickname can itself be an address or a pasted login code.
export function cardName(nickname) {
  const compact = nickname.toUpperCase().replace(/[-\s]/g, '');
  return nickname.includes('@') || /TAENG[A-HJ-NP-Z2-9]{12}/.test(compact) ||
    /^[A-HJ-NP-Z2-9]{12}$/.test(compact) ? 'Taenggeu' : nickname;
}
