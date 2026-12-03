// Experience multiplier for monsters of level `monster` killed by a level `player` character.
// 1 = full experience. The level difference counts in both directions (under- and overleveled).
function xpMultiplier(player, monster) {
  const over = Math.max(Math.abs(monster - player) - (3 + Math.floor(player / 16)), 0);
  return Math.pow((player + 5) / (player + 5 + Math.pow(over, 2.5)), 1.3);
}

module.exports = { xpMultiplier };
