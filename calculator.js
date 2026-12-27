/* Moteur de probabilités du calculateur de vœux. */
(() => {
  'use strict';

  function clampInt(value, min, max) {
    const n = Number(value);

    return Number.isFinite(n)
      ? Math.max(min, Math.min(max, Math.floor(n)))
      : min;
  }

  function fiveStarRate(banner, pity) {
    const pullNumber = pity + 1;

    if (banner === 'character') {
      if (pullNumber >= 90) return 1;

      return Math.min(
        1,
        0.006 + 0.06 * Math.max(0, pullNumber - 73)
      );
    }

    if (pullNumber >= 80) return 1;

    return Math.min(
      1,
      0.007 + 0.07 * Math.max(0, pullNumber - 62)
    );
  }

  // Probabilité cumulée d'obtenir le nombre d'exemplaires souhaité.
  function successCdf(
    banner,
    maxPulls,
    wantedCopies,
    initialPity,
    guaranteed,
    path,
    radiance
  ) {
    const cdf = new Float64Array(maxPulls + 1);

    if (wantedCopies <= 0) {
      cdf.fill(1);
      return cdf;
    }

    const encode = (copies, pity, guarantee, fatePoint, rad) =>
      `${copies}|${pity}|${Number(Boolean(guarantee))}|${Number(Boolean(fatePoint))}|${rad}`;

    let states = new Map([
      [encode(0, initialPity, guaranteed, path, radiance), 1]
    ]);

    const radianceRate = [0.5, 0.525, 0.75, 1];

    for (let pull = 1; pull <= maxPulls; pull++) {
      const next = new Map();
      let newlySuccessful = 0;

      function add(copies, pity, guarantee, fatePoint, rad, mass) {
        if (!Number.isFinite(mass) || mass <= 0) return;

        if (copies >= wantedCopies) {
          newlySuccessful += mass;
          return;
        }

        const key = encode(copies, pity, guarantee, fatePoint, rad);

        next.set(key, (next.get(key) || 0) + mass);
      }

      for (const [key, mass] of states) {
        const [copies, pity, guarantee, fatePoint, rad] =
          key.split('|').map(Number);

        const starChance = fiveStarRate(banner, pity);

        // Aucun 5★.
        add(
          copies,
          pity + 1,
          guarantee,
          fatePoint,
          rad,
          mass * (1 - starChance)
        );

        if (banner === 'character') {
          const featuredChance = guarantee
            ? 1
            : radianceRate[Math.min(3, rad)];

          // Personnage vedette obtenu.
          add(
            copies + 1,
            0,
            0,
            0,
            guarantee ? rad : 0,
            mass * starChance * featuredChance
          );

          // Personnage non vedette obtenu.
          if (!guarantee) {
            add(
              copies,
              0,
              1,
              0,
              Math.min(3, rad + 1),
              mass * starChance * (1 - featuredChance)
            );
          }
        } else {
          const targetChance = fatePoint
            ? 1
            : (guarantee ? 0.5 : 0.375);

          // Arme sélectionnée obtenue.
          add(
            copies + 1,
            0,
            0,
            0,
            0,
            mass * starChance * targetChance
          );

          // Autre 5★ : obtention d'un point de destin.
          if (!fatePoint) {
            add(
              copies,
              0,
              0,
              1,
              0,
              mass * starChance * (1 - targetChance)
            );
          }
        }
      }

      cdf[pull] = Math.min(1, cdf[pull - 1] + newlySuccessful);
      states = next;

      if (states.size === 0) {
        cdf.fill(cdf[pull], pull + 1);
        break;
      }
    }

    return cdf;
  }

  function toPmf(cdf) {
    const pmf = new Float64Array(cdf.length);

    pmf[0] = cdf[0];

    for (let i = 1; i < cdf.length; i++) {
      pmf[i] = Math.max(0, cdf[i] - cdf[i - 1]);
    }

    return pmf;
  }

  function worstCasePulls(
    banner,
    copies,
    initialPity,
    initialGuarantee,
    initialPath,
    initialRadiance
  ) {
    const hardPity = banner === 'character' ? 90 : 80;

    let pulls = 0;
    let pity = initialPity;
    let guarantee = initialGuarantee;
    let path = initialPath;
    let radiance = initialRadiance;

    for (let i = 0; i < copies; i++) {
      pulls += hardPity - pity;
      pity = 0;

      if (banner === 'character') {
        if (guarantee) {
          guarantee = false;
        } else if (radiance >= 3) {
          radiance = 0;
        } else {
          radiance++;
          pulls += hardPity;
        }
      } else {
        if (path) {
          path = false;
        } else {
          pulls += hardPity;
        }
      }
    }

    return pulls;
  }

  function calculate(input) {
    const characterCopies = clampInt(input.characterCopies, 0, 7);
    const weaponCopies = clampInt(input.weaponCopies, 0, 5);
    const wishes = clampInt(input.wishes, 0, 1000000);

    const characterPity = clampInt(input.characterPity, 0, 89);
    const weaponPity = clampInt(input.weaponPity, 0, 79);
    const radiance = clampInt(input.radiance, 0, 3);

    const characterGuaranteed = Boolean(Number(input.characterGuaranteed));
    const fatePoint = clampInt(input.fatePoint, 0, 1);

    const guaranteedPulls =
      worstCasePulls(
        'character',
        characterCopies,
        characterPity,
        characterGuaranteed,
        0,
        radiance
      )
      + worstCasePulls(
        'weapon',
        weaponCopies,
        weaponPity,
        false,
        fatePoint,
        0
      );

    const maxNeeded = characterCopies * 180 + weaponCopies * 160;
    const limit = Math.min(wishes, maxNeeded);

    const characterCdf = successCdf(
      'character',
      limit,
      characterCopies,
      characterPity,
      characterGuaranteed,
      0,
      radiance
    );

    const weaponCdf = successCdf(
      'weapon',
      limit,
      weaponCopies,
      weaponPity,
      false,
      fatePoint,
      0
    );

    const characterPmf = toPmf(characterCdf);

    // Combine les probabilités des deux bannières
    // en partageant le stock de vœux entre les objectifs.
    let combined = 0;

    for (let charPulls = 0; charPulls <= limit; charPulls++) {
      combined +=
        characterPmf[charPulls] * weaponCdf[limit - charPulls];
    }

    const safe = value => Number.isFinite(value)
      ? Math.max(0, Math.min(1, value))
      : 0;

    return {
      combined: safe(combined),
      characterOnly: safe(characterCdf[limit]),
      weaponOnly: safe(weaponCdf[limit]),
      wishes,
      characterCopies,
      weaponCopies,
      guaranteedPulls
    };
  }

  window.WishCalculator = { calculate };
})();
