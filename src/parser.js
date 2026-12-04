// Turns raw Client.txt lines into zone events.
//
// Lines we care about (verify against your own log, GGG can change formats):
//   ... [INFO Client 1234] Generating level 3 area "G1_1" with seed 12345
//   ... [INFO Client 1234] : You have entered Clearfell.

const GENERATING = /Generating level (\d+) area "([^"]+)" with seed (\d+)/;
const LEVELUP = /\] : (.+?) \((.+?)\) is now level (\d+)\s*$/;
const SCENE = /\[SCENE\] Set Source \[(.+?)\]/;

class ZoneParser {
  feed(line) {
       
    let m = GENERATING.exec(line);
    if (m) return { type: 'generating', level: Number(m[1]), areaId: m[2], seed: m[3] };

    m = LEVELUP.exec(line);
    if (m) return { type: 'levelup', name: m[1], className: m[2], level: Number(m[3]) };

    m = SCENE.exec(line);
     if (m && m[1] === '(unknown)') return { type: 'menu' }; // character selection screen
    if (m && !/^\(.*\)$/.test(m[1])) return { type: 'entered', name: m[1] };

    return null;
  }
}

module.exports = { ZoneParser, GENERATING, SCENE, LEVELUP };