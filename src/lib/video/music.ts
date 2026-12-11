import { LOGO_SECONDS, REEL_BPM, totalSeconds, type Project, type Suggestion } from "./project";

// Business accounts only get commercially cleared audio in Instagram/Facebook, so lead with a
// searchable style near the reel's cutting tempo; the examples show the sound to look for.
const styles = [
  { style: "Deep house", search: "deep house", bpm: 122, section: "Pick a track with a steady four-on-the-floor kick and start where the bassline enters.", examples: ["Gorgon City ft. MNEK – Ready for Your Love", "Duke Dumont – Ocean Drive", "Route 94 – My Love"] },
  { style: "Tech house", search: "tech house", bpm: 126, section: "Start on the first full groove after the intro; the punchy kick suits fast cuts.", examples: ["Fisher – Losing It", "Chris Lake – Turn Off the Lights", "John Summit – Where You Are"] },
  { style: "Funky house", search: "funky house", bpm: 124, section: "Use the guitar or disco-sample loop once the drums are fully in.", examples: ["Purple Disco Machine & Sophie and the Giants – Hypnotized", "Modjo – Lady (Hear Me Tonight)", "Stardust – Music Sounds Better with You"] },
  { style: "Melodic house", search: "melodic house", bpm: 120, section: "Start just before the main synth lead so the reveal lands on it.", examples: ["RÜFÜS DU SOL – Innerbloom", "Lane 8 – Brightest Lights", "Fred again.. – Delilah (pull me out of this)"] },
  { style: "Garage house", search: "uk garage", bpm: 128, section: "Use the shuffled drum groove; start on the first kick after a vocal chop.", examples: ["Disclosure – Latch", "Artful Dodger – Re-Rewind", "Sweet Female Attitude – Flowers"] },
  { style: "Drift phonk (JDM)", search: "drift phonk", bpm: 124, section: "Start at the drop where the cowbell melody and 808s come in together.", examples: ["Kordhell – Murder in My Mind", "DVRST – Close Eyes", "INTERWORLD – Metamorphosis"] },
  { style: "City pop / JDM", search: "city pop", bpm: 112, section: "Use the chorus with the full band; it suits slower, glossier reveals.", examples: ["Mariya Takeuchi – Plastic Love", "Miki Matsubara – Stay with Me", "Tatsuro Yamashita – Ride on Time"] },
  { style: "Future funk", search: "future funk", bpm: 118, section: "Start on the chopped vocal hook once the side-chained beat is going.", examples: ["Night Tempo – Plastic Love (remix)", "Macross 82-99 (any track)", "Yung Bae (any track)"] },
];

export function suggestMusic(project: Project, previous: string[]): Suggestion[] {
  if (!project.clips.length) return [];
  const firstCut = project.clips[0].length;
  const shortlist = styles
    .filter(({ style }) => !previous.includes(style))
    .map((style) => ({ style, score: Math.abs(style.bpm - REEL_BPM) + Math.random() * 3 }))
    .sort((a, b) => a.score - b.score)
    .slice(0, 4);
  return shortlist.map(({ style }, index) => {
    if (project.logo && (index === 0 || project.clips.length === 1)) {
      return { ...style, time: totalSeconds(project) - LOGO_SECONDS, sync: "Land a strong beat on the QTM logo reveal." };
    }
    if (project.clips.length > 1) {
      return { ...style, time: firstCut, sync: "Land a kick on the cut into the second shot." };
    }
    return { ...style, time: 0, sync: "Start the first shot on a strong downbeat." };
  });
}
