(function () {
  const tiers = [
    { id: 'audio', label: 'Audio', max: 0, rate: 0.5 },
    { id: 'hd', label: 'HD', max: 921600, rate: 1 },
    { id: 'fullHd', label: 'Full HD', max: 2073600, rate: 2 },
    { id: 'twoK', label: '2K', max: 3686400, rate: 4 },
    { id: 'twoKPlus', label: '2K+', max: 8847360, rate: 8 },
  ];
  const rates = Object.fromEntries(tiers.map(({ id, rate }) => [id, rate]));
  const recordingRate = 3;
  const recordingSize = [1280, 720];
  const teacherSizes = {
    pip: { high: [640, 360], low: [320, 180] },
    fullscreen: { high: [1280, 720], low: [640, 360] },
    gallery: { high: [960, 540], low: [480, 270] },
  };
  const studentSize = [320, 180];
  const otherPresets = {
    camera: [
      ['camera-360p', '360p', [640, 360]],
      ['camera-720p', '720p', [1280, 720]],
      ['camera-1080p', '1080p', [1920, 1080]],
    ],
    screen: [
      ['screen-480p', '480p', [854, 480]],
    ],
  };

  function resolutionProfiles(kind, isTeacher, classType) {
    if (kind === 'screen') {
      return [
        ['screen-720p', '720p screen share', [1280, 720]],
        ['screen-1080p', '1080p screen share', [1920, 1080]],
      ];
    }
    if (kind !== 'camera') return [];
    if (!isTeacher) return [['student-camera', 'Onstage student camera', studentSize]];
    const { high, low } = teacherSizes[classType];
    return [
      ['teacher-high', 'Teacher High', high],
      ['teacher-low', 'Teacher Low', low],
    ];
  }

  function resolutionFields([profile, , [width, height]]) {
    return { profile, width, height };
  }

  function example(index) {
    const teacher = {
      id: 'teacher', name: 'Teacher', count: 1,
      streams: [{
        id: 'camera', kind: 'camera',
        ...resolutionFields(resolutionProfiles('camera', true, 'fullscreen')[0]),
      }],
      subscriptions: [],
    };
    const students = {
      id: 'students', name: 'Students in audience', count: index === 1 ? 95 : 100,
      streams: [], subscriptions: ['camera'],
    };
    const groups = [teacher, students];
    if (index === 1) {
      groups.push({
        id: 'stage', name: 'Students onstage', count: 5,
        streams: [{
          id: 'stage-camera', kind: 'camera', minutes: 30,
          ...resolutionFields(resolutionProfiles('camera', false)[0]),
        }],
        subscriptions: ['camera', 'stage-camera'],
      });
      teacher.subscriptions.push('stage-camera');
      students.subscriptions.push('stage-camera');
    } else if (index === 2) {
      teacher.streams.push({
        id: 'share', kind: 'screen', minutes: 40,
        ...resolutionFields(resolutionProfiles('screen')[0]),
      });
      students.subscriptions.push('share');
    }
    return { duration: 60, groups };
  }

  function estimate({ duration, groups, rates: prices, record = false, recordingRate: webRate, lectures = 1 }) {
    if (!Number.isFinite(duration) || duration <= 0 || duration > 1440) {
      throw new Error('Enter a lecture duration greater than 0 and up to 1,440 minutes.');
    }
    if (!Number.isSafeInteger(lectures) || lectures < 1) {
      throw new Error('Enter a whole number of lectures, at least one.');
    }
    if ([...tiers.map(tier => prices[tier.id]), webRate].some(rate => !Number.isFinite(rate) || rate < 0)) {
      throw new Error('Billing rates must be zero or greater.');
    }
    const times = new Set([0, duration]);
    const video = [];
    for (const group of groups) {
      if (!Number.isSafeInteger(group.count) || group.count < 1) {
        throw new Error(`${group.name}: enter at least one user.`);
      }
      for (const stream of group.streams) {
        const { kind, width, height } = stream;
        if (kind === 'audio') continue;
        const publishers = kind === 'camera' ? (stream.cameraPublishers ?? group.count) : 1;
        if (kind === 'camera') {
          if (!Number.isSafeInteger(publishers) || publishers < 0 || publishers > group.count) {
            throw new Error(`${group.name}: enter a whole number of video publishers between 0 and ${group.count}.`);
          }
          if (publishers === 0) continue;
        }
        const minutes = stream.minutes ?? duration;
        if (!Number.isFinite(minutes) || minutes < 0 || minutes > duration) {
          const type = kind === 'screen' ? 'screen-share' : 'camera';
          throw new Error(`${group.name}: enter ${type} minutes between 0 and ${duration}.`);
        }
        if (minutes === 0) continue;
        if (![width, height].every(value => Number.isSafeInteger(value) && value > 0) ||
            !Number.isSafeInteger(width * height)) {
          throw new Error(`${group.name}: stream dimensions must be positive whole numbers.`);
        }
        if (kind === 'screen' && group.count !== 1) {
          throw new Error(`${group.name}: give the person sharing their screen a user group of one.`);
        }
        video.push({ id: stream.id, owner: group, pixels: width * height, kind, publishers, minutes });
      }
    }
    const shares = video.filter(stream => stream.kind === 'screen');
    const shareMinutes = shares.reduce((sum, stream) => sum + stream.minutes, 0);
    if (shareMinutes - duration > duration * Number.EPSILON * 8) {
      throw new Error('Only one screen can be shared at a time. Total share minutes cannot exceed the lecture duration.');
    }
    // Estimate all cameras as ending together; schedule screen shares back-to-back.
    let shareEnd = duration;
    for (let index = shares.length - 1; index >= 0; index--) {
      const stream = shares[index];
      stream.end = shareEnd;
      stream.start = Math.max(0, shareEnd - stream.minutes);
      shareEnd = stream.start;
    }
    for (const stream of video) {
      if (stream.kind === 'camera') {
        stream.start = duration - stream.minutes;
        stream.end = duration;
      }
      times.add(stream.start);
      times.add(stream.end);
    }
    const points = [...times].sort((a, b) => a - b);
    const summaries = groups.map(group => {
      const rows = [];
      const subscribed = video.filter(stream => group.subscriptions.includes(stream.id));
      let previous = new Map();
      for (let i = 0; i < points.length - 1; i++) {
        const start = points[i];
        const end = points[i + 1];
        let received = 0;
        const ownCameras = new Map();
        for (const stream of subscribed) {
          if (stream.start > start || stream.end <= start) continue;
          if (stream.owner === group) {
            if (stream.kind === 'screen') continue;
            ownCameras.set(stream.publishers, (ownCameras.get(stream.publishers) ?? 0) + stream.pixels);
          }
          received += stream.publishers * stream.pixels;
        }
        // Smaller publisher sets are nested within larger ones in the same group.
        const cohorts = [];
        let remaining = group.count;
        for (const [publishers, pixels] of [...ownCameras].sort(([a], [b]) => b - a)) {
          cohorts.push([remaining - publishers, received]);
          remaining = publishers;
          received -= pixels;
        }
        cohorts.push([remaining, received]);
        const current = new Map();
        for (const [users, pixels] of cohorts) {
          if (!users) continue;
          const key = `${users}:${pixels}`;
          const existing = previous.get(key);
          if (existing) {
            existing.end = end;
            current.set(key, existing);
          } else {
            const tier = tiers.find(candidate => pixels <= candidate.max);
            if (!tier) throw new Error(`${group.name}: aggregate video exceeds 8,847,360 pixels, the highest tier on the rate card.`);
            const row = { start, end, users, pixels, tier: tier.label, tierId: tier.id, rate: prices[tier.id] };
            rows.push(row);
            current.set(key, row);
          }
        }
        previous = current;
      }
      for (const row of rows) {
        row.minutes = (row.end - row.start) * row.users;
        row.cost = row.minutes * row.rate / 1000;
      }
      return { id: group.id, rows, cost: rows.reduce((sum, row) => sum + row.cost, 0) };
    });
    const live = summaries.reduce((sum, group) => sum + group.cost, 0);
    const recording = record ? duration * webRate / 1000 : 0;
    const total = live + recording;
    const projected = total * lectures;
    if (!Number.isFinite(projected)) throw new Error('The inputs are too large to calculate an estimate.');

    const byTier = new Map(tiers.map(({ id, label }) => [id, { label, rate: prices[id], minutes: 0, cost: 0 }]));
    for (const { rows } of summaries) {
      for (const row of rows) {
        const tier = byTier.get(row.tierId);
        tier.minutes += row.minutes;
        tier.cost += row.cost;
      }
    }
    return { live, recording, total, projected, summaries, tierTotals: [...byTier.values()] };
  }

  const billing = { tiers, rates, recordingRate, recordingSize, resolutionProfiles, otherPresets, resolutionFields, example, estimate };
  if (typeof module === 'object' && module.exports) module.exports = billing;
  else globalThis.LectureBilling = billing;
})();
