const labels = ['0', '15', '30', '40'];

export function createScore() {
  return { points: [0, 0], games: [0, 0], labels: ['0', '0'], tiebreak: false };
}

function pointLabels([a, b]) {
  if (Math.min(a, b) < 3) return [labels[a], labels[b]];
  if (a === b) return ['平分', '平分'];
  return a > b ? ['AD', '40'] : ['40', 'AD'];
}

export function scorePoint(score, side, server, length) {
  const other = 1 - side;
  const { points, games } = score;
  points[side]++;

  if (score.tiebreak) {
    score.labels = points.map(String);
    if (points[side] >= 7 && points[side] - points[other] >= 2) {
      games[side]++;
      return { server, winner: side };
    }
    if ((points[0] + points[1]) % 2 === 1) server = 1 - server;
    return { server, winner: null };
  }

  if (points[side] < 4 || points[side] - points[other] < 2) {
    score.labels = pointLabels(points);
    return { server, winner: null };
  }

  games[side]++;
  score.points = [0, 0];
  score.labels = ['0', '0'];
  score.tiebreak = games[0] === length && games[1] === length;
  const wonSet = games[side] >= length && games[side] - games[other] >= 2;
  return { server: 1 - server, winner: wonSet ? side : null };
}
