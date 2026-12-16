// Fallback for scriptable players when media-control isn't installed.
function run(players) {
  for (const id of players) {
    try {
      const player = Application(id);
      if (player.running() && player.playerState() === 'playing') {
        const track = player.currentTrack;
        return JSON.stringify({playing: true, title: track.name(), artist: track.artist(), bundleIdentifier: id});
      }
    } catch (_) {}
  }
  return 'null';
}
