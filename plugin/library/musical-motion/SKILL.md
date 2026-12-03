---
name: musical-motion
description: Animer formes et calques depuis le rythme, la partition et une enveloppe fournie, avec les helpers déterministes locaux de Motion Studio.
---

# Mouvement musical

Guide original du Studio. Charger `vendor/motion-math.js` dans le HTML et calculer chaque propriété depuis le temps reçu par `window.renderAt(t)`, en secondes. Aucun état de l'image précédente, minuterie ou hasard non semé.

La partition officielle reste la source des notes : retourner `score: [{midi, frame, durationFrames, gain}]` avec le HTML. Le Studio la valide, synthétise le son hors navigateur et l'expose dans `timing.json` sous `notes`. Charger ce fichier avant `__ready=true`. Convertir les frames avec son `fps` ; respecter aussi `soundOffsetFrames` pour suivre les notes audibles. Ne pas recréer une horloge audio ou compter les appels à `renderAt`.

- `beatPulse(t, bpm=120, offset=0, decay=8)` vaut zéro avant le premier beat à `offset`, puis un à chaque beat et `exp(-decay * phase)` entre deux beats. Tous les nombres doivent être finis, `bpm > 0`, `decay >= 0`. Cette pulsation continue ne remplace pas les repères arrondis en frames de la partition.
- `envelope(t, points)` interpole des paires `[secondes, valeur]` finies aux temps strictement croissants. Les valeurs aux extrémités sont maintenues ; un tableau vide vaut zéro, un seul point garde sa valeur. Les valeurs ne sont pas limitées à 0–1 : appliquer `clamp` si l'effet le demande. Une enveloppe préanalysée doit être fournie par l'utilisateur ; ce helper ne charge ni n'analyse un son et ne détecte pas automatiquement ses beats.
- `cue(t, start, end)` renvoie `{active, progress}` pour `[start, end)`. `progress` reste entre zéro et un, y compris hors intervalle ; à `end`, `active` vaut faux et `progress` vaut un. Les bornes sont finies et `end > start`.

Exemple de fragment pour un élément existant `id="motif"` :

```html
<script src="vendor/motion-math.js"></script>
<script type="module">
const response = await fetch('timing.json');
if (!response.ok) throw Error('Horloge indisponible');
const timing = await response.json();
const motif = document.getElementById('motif');
// Aucun relevé audio fourni ici : envelope(t, []) vaut zéro.
const suppliedEnvelope = [];
const note = timing.notes[0];
const start = note ? (note.frame + timing.soundOffsetFrames) / timing.fps : 0;
const end = note ? start + note.durationFrames / timing.fps : 1;
window.renderAt = t => {
  const event = MotionMath.cue(t, start, end);
  const pulse = MotionMath.beatPulse(t, timing.bpm, timing.soundOffsetFrames / timing.fps);
  const level = MotionMath.clamp(MotionMath.envelope(t, suppliedEnvelope));
  motif.style.transform = `scale(${1 + .1 * pulse + .05 * level})`;
  motif.style.opacity = note && event.active ? '1' : '.5';
};
window.__ready = true;
</script>
```

Vérifier le début et la fin de chaque repère, puis demander des temps dans le désordre, par exemple `0, 2, .5, 2` : les deux états à deux secondes doivent être identiques. Les calques restent pilotés par cette horloge unique. Aucun moteur ni package supplémentaire, aucune musique ou voix externe n'est nécessaire ou fournie par ce complément.
