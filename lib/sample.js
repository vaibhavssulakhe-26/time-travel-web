// Clearly labelled fake demo nodes (sample:true). Deterministic for a given `now`.
// Hosts use the reserved ".example" TLD so they can never be real sites.
const DAY = 86400000;
const MIN = 60000;

const BRANCHES = [
  { daysAgo: 61, hour: 20, offsets: [0, 6, 15, 22, 40, 1500, 1530], parents: [null, 0, 1, 1, 3, 0, 5], pages: [
    ["bookshop.example", "/books/the-glass-orchard", "The Glass Orchard — Novel | Bookshop", "A quiet novel about a family restoring an orchard on a tidal island. 412 pages, paperback, 14.99."],
    ["reviewhub.example", "/reviews/glass-orchard", "Reader reviews: The Glass Orchard", "Readers praise the slow, atmospheric prose. Average rating 4.3 out of 5 from 1,820 reviews."],
    ["litmag.example", "/interviews/mara-venn", "Interview with Mara Venn, author of The Glass Orchard", "The author talks about writing on an island and the research behind the orchard scenes."],
    ["citylibrary.example", "/catalog/glass-orchard", "City Library catalogue: The Glass Orchard", "3 copies available at the central branch. The ebook has a two-week waiting list."],
    ["bookshop.example", "/sample/glass-orchard", "Read a sample: The Glass Orchard, chapter one", "The tide came in early that autumn, and with it the first of the letters."],
    ["bookshop.example", "/lists/quiet-island-novels", "Quiet novels set on islands", "A reading list of twelve slow, atmospheric novels set on small islands."],
    ["readinglist.example", "/my/to-read", "My to-read list", "Seven books saved, including The Glass Orchard and two island novels."],
  ] },
  { daysAgo: 44, hour: 18, offsets: [0, 8, 20, 31, 55, 1490, 1520], parents: [null, 0, 0, 0, 0, 4, 0], pages: [
    ["trailmaps.example", "/routes/lake-ridge-3-day", "Lake Ridge 3-day circular route", "A 46 km circular walk over three days with two hut stays. Moderate difficulty, 1,900 m total ascent."],
    ["weatherdesk.example", "/forecast/lake-ridge", "Lake Ridge 7-day mountain forecast", "Cold nights, showers likely on Thursday, clear on the ridge by Saturday morning."],
    ["huts.example", "/hut/north-col", "North Col Hut: availability and prices", "Dormitory beds from 32 per night, dinner and breakfast included. Booking opens 60 days ahead."],
    ["railtimes.example", "/timetable/valley-line", "Valley Line train timetable", "Hourly trains from the city to Lakeford, journey time 1 hour 52 minutes."],
    ["gearlab.example", "/reviews/trail-boots-2026", "Best trail boots tested: 2026 roundup", "We tested nine pairs over 120 km. The mid-weight leather pair won for grip and comfort."],
    ["gearlab.example", "/guides/packing-list-3-day", "Three-day hiking packing list", "Base layer, rain shell, water capacity of 1.5 litres, headtorch, first aid kit, map and compass."],
    ["trailmaps.example", "/routes/lake-ridge-alt-descent", "Lake Ridge: alternative descent via the waterfall", "A gentler descent adding 3 km, useful if cloud covers the ridge."],
  ] },
  { daysAgo: 29, hour: 9, offsets: [0, 7, 18, 33, 1480, 1510], parents: [null, 0, 1, 2, 3, 3], pages: [
    ["breadclub.example", "/guides/sourdough-starter", "How to build a sourdough starter in 7 days", "Feed equal weights of flour and water daily. Bubbles and a sweet sour smell mean it is ready."],
    ["breadclub.example", "/tools/hydration-calculator", "Dough hydration calculator", "Enter flour and water weights to get hydration. Most country loaves sit between 70 and 78 percent."],
    ["millfield.example", "/flour/strong-white-vs-wholemeal", "Strong white vs wholemeal flour for sourdough", "Wholemeal absorbs more water and ferments faster. Blend 20 percent for flavour without a dense crumb."],
    ["breadclub.example", "/recipes/country-loaf", "Beginner country loaf recipe", "500 g flour, 375 g water, 100 g starter, 10 g salt. Bulk ferment 5 hours, bake in a covered pot."],
    ["kitchenwise.example", "/equipment/dutch-oven", "Do you need a Dutch oven for bread?", "A heavy lidded pot traps steam for a crisp crust. A baking stone with a steam tray also works."],
    ["breadclub.example", "/troubleshooting/dense-crumb", "Why is my sourdough dense? Troubleshooting guide", "Under-proofing, a weak starter or too little water are the most common causes."],
  ] },
  { daysAgo: 19, hour: 14, offsets: [0, 12, 30, 45, 70, 110, 160], parents: [null, 0, 0, 2, 1, 1, 5], pages: [
    ["devnotes.example", "/idb/transactions-explained", "IndexedDB transactions explained", "A transaction auto-commits when no requests are pending. Do not await unrelated promises inside one."],
    ["devnotes.example", "/idb/structured-clone", "What structured clone can and cannot store", "Blobs, typed arrays and dates are supported. Functions and DOM nodes are not."],
    ["devnotes.example", "/extensions/service-worker-lifecycle", "Extension service workers: lifecycle and idle timeout", "Workers stop after about 30 seconds idle. Persist state in storage, not in global variables."],
    ["devnotes.example", "/extensions/storage-session", "chrome.storage.session explained", "In-memory storage cleared when the browser closes, shared across extension contexts."],
    ["codeforum.example", "/q/canvas-offscreen-jpeg", "How do I downscale an image in a worker with OffscreenCanvas?", "Decode with createImageBitmap, draw into an OffscreenCanvas, then convertToBlob with a quality value."],
    ["devnotes.example", "/perf/lazy-thumbnails", "Lazy-loading thumbnails with IntersectionObserver", "Observe each image, load on intersect, and revoke object URLs when it leaves the viewport."],
    ["codeforum.example", "/q/cosine-similarity-js", "Cosine similarity in plain JavaScript", "Dot product divided by the product of the vector lengths. Guard against zero vectors."],
  ] },
  { daysAgo: 82, hour: 11, offsets: [0, 10, 25, 45, 80, 120], parents: [null, 0, 0, 2, 2, 0], pages: [
    ["growguide.example", "/tomatoes/early-blight", "Tomato early blight: identify and treat", "Dark concentric spots on lower leaves. Remove affected foliage and water at the base."],
    ["growguide.example", "/tomatoes/staking-methods", "Staking and pruning tomatoes", "Remove side shoots on cordon varieties and tie the main stem every 20 cm."],
    ["gardenlab.example", "/soil/raised-bed-calculator", "Raised bed soil volume calculator", "A 1.2 m by 2.4 m bed filled to 30 cm needs about 0.86 cubic metres of soil."],
    ["seedshop.example", "/varieties/cherry-tomatoes", "Cherry tomato varieties for small gardens", "Sungold, Gardener's Delight and Tumbling Tom compared for yield and flavour."],
    ["gardenlab.example", "/compost/hot-composting", "Hot composting in a small garden", "Balance greens and browns, turn weekly, and reach 55 degrees for fast compost."],
    ["growguide.example", "/calendar/autumn-jobs", "Autumn jobs in the vegetable garden", "Clear spent crops, sow green manure, and plant garlic before the first hard frost."],
  ] },
  { daysAgo: 7, hour: 21, offsets: [0, 9, 22, 38, 65, 1450, 1475], parents: [null, 0, 0, 0, 2, 0, 3], pages: [
    ["techbench.example", "/laptops/best-for-developers", "Best laptops for developers in 2026", "We ranked twelve laptops on keyboard, battery life, and sustained compile performance."],
    ["techbench.example", "/guides/how-much-ram", "How much RAM do you really need?", "16 GB suits most work; 32 GB helps with containers and large builds. 8 GB is tight."],
    ["techbench.example", "/reviews/ultralight-14", "Ultralight 14 review: 11 hours of battery", "A 1.2 kg chassis with a bright panel; the soldered 16 GB of RAM cannot be upgraded."],
    ["techbench.example", "/reviews/workhorse-15", "Workhorse 15 review: upgradable and loud", "Two RAM slots, a good keyboard, and fans that spin up under load."],
    ["pricewatch.example", "/compare/ultralight-14-vs-workhorse-15", "Ultralight 14 vs Workhorse 15: price comparison", "Ultralight 14 from 1,149; Workhorse 15 from 999 with 16 GB."],
    ["forumtalk.example", "/t/linux-support-laptops", "Which laptops run Linux well?", "Owners report suspend and webcam work out of the box on both models."],
    ["pricewatch.example", "/alerts/workhorse-15", "Price alert: Workhorse 15", "Alert set for a drop below 949."],
  ] },
];

export function generateSamples(now = Date.now()) {
  const out = [];
  BRANCHES.forEach((b, bi) => {
    const d = new Date(now - b.daysAgo * DAY);
    const base = new Date(d.getFullYear(), d.getMonth(), d.getDate(), b.hour).getTime();
    b.pages.forEach(([host, path, title, snippet], i) => {
      out.push({
        id: `sample-${bi}-${i}`,
        url: `https://${host}${path}`,
        title,
        time: base + b.offsets[i] * MIN,
        snippet,
        parentId: b.parents[i] === null ? null : `sample-${bi}-${b.parents[i]}`,
        tabId: null,
        hasShot: false,
        shotStatus: "sample (no screenshot)",
        sample: true,
        imported: false,
      });
    });
  });
  return out.sort((a, b) => a.time - b.time);
}

// ---- About three years of SAMPLE pages for demos: the base samples (the last two months) plus older invented topics.
// Every page is flagged sample:true and uses the reserved ".example" TLD. Never touches real or imported history.
const OLDER = [
  { daysAgo: 150, hour: 19, host: "passportdesk.example", topic: "passport", parents: [null, 0, 1, 1, 3], pages: [
    ["/renew/steps", "Renewing a passport: step by step", "Check validity, fill the form, send two photos and the old passport."],
    ["/photos/rules", "Passport photo rules and common rejections", "Neutral face, plain background, no glasses glare, 35 by 45 mm."],
    ["/fees/standard-vs-fast", "Standard vs fast-track passport fees", "Fast-track costs more and takes about one week."],
    ["/status/track", "Track your passport application", "Enter the reference number to see the current stage."],
    ["/faq/lost", "What to do if your passport is lost", "Report it, then apply for an emergency travel document."],
  ] },
  { daysAgo: 270, hour: 10, host: "gardenpatch.example", topic: "garden", parents: [null, 0, 0, 2, 3, 1], pages: [
    ["/plan/raised-beds", "Planning raised beds for a small garden", "Beds 1.2 m wide are easy to reach from both sides."],
    ["/soil/compost-mix", "Best soil and compost mix for vegetables", "Two parts topsoil, one part compost, one part grit."],
    ["/seeds/spring-sowing", "Spring sowing calendar", "Sow peas and broad beans early, tomatoes under cover."],
    ["/pests/slugs", "Keeping slugs off young plants", "Copper tape, beer traps and evening watering help."],
    ["/tools/watering-timer", "Choosing a watering timer", "Battery timers suit one hose; wired ones suit drip lines."],
    ["/guide/crop-rotation", "Crop rotation made simple", "Rotate legumes, brassicas, roots and fruiting crops."],
  ] },
  { daysAgo: 390, hour: 20, host: "guitarlab.example", topic: "guitar", parents: [null, 0, 1, 2, 2, 4], pages: [
    ["/start/first-chords", "Your first five guitar chords", "Em, Am, C, G and D cover hundreds of songs."],
    ["/gear/beginner-acoustic", "Choosing a beginner acoustic guitar", "Action height and body size matter more than brand."],
    ["/practice/routine", "A 20-minute daily practice routine", "Warm up, chord changes, one song, five minutes of rhythm."],
    ["/theory/capo", "What a capo does", "A capo shortens the strings so you keep easy shapes in other keys."],
    ["/songs/campfire", "Ten campfire songs with four chords", "All use G, C, D and Em."],
  ] },
  { daysAgo: 560, hour: 8, host: "marathonprep.example", topic: "marathon", parents: [null, 0, 1, 1, 3, 0], pages: [
    ["/plan/16-week", "A 16-week marathon plan for first-timers", "Three runs a week plus one long run, peaking at 32 km."],
    ["/shoes/road-guide", "Road running shoes: what to look for", "Cushioning, drop and fit; replace after about 700 km."],
    ["/fuel/race-day", "Race-day fuelling", "Aim for 30 to 60 g of carbohydrate per hour after the first hour."],
    ["/taper/last-three-weeks", "How to taper before a marathon", "Cut volume by a third, keep some intensity."],
    ["/pace/calculator", "Marathon pace calculator", "Enter a target time to get splits per kilometre."],
    ["/injury/shin-splints", "Shin splints: causes and recovery", "Reduce load, strengthen calves, build back slowly."],
  ] },
  { daysAgo: 720, hour: 15, host: "homereno.example", topic: "kitchen", parents: [null, 0, 0, 2, 3, 3, 1], pages: [
    ["/budget/kitchen-costs", "Kitchen renovation costs: a realistic budget", "Cabinets are about a third of the total cost."],
    ["/layout/work-triangle", "The kitchen work triangle", "Keep sink, hob and fridge within a short walk."],
    ["/surfaces/worktop-compare", "Worktops compared: laminate, quartz, wood", "Quartz resists stains; wood needs oiling."],
    ["/electric/regulations", "Electrical rules for kitchen sockets", "Use a qualified electrician for new circuits."],
    ["/lighting/under-cabinet", "Under-cabinet lighting ideas", "Warm LED strips avoid shadows on the worktop."],
    ["/flooring/tiles-vs-vinyl", "Kitchen flooring: tiles or vinyl", "Vinyl is warmer underfoot; tiles last longer."],
    ["/contractors/quotes", "How to compare contractor quotes", "Ask for itemised quotes and a written timeline."],
  ] },
  { daysAgo: 1060, hour: 21, host: "photoschool.example", topic: "photo", parents: [null, 0, 1, 1, 3], pages: [
    ["/basics/exposure-triangle", "The exposure triangle explained", "Aperture, shutter speed and ISO trade off against each other."],
    ["/composition/rule-of-thirds", "Composition: the rule of thirds", "Place the subject on a grid intersection."],
    ["/gear/first-lens", "Your first lens after the kit lens", "A 50 mm prime is light and sharp."],
    ["/edit/raw-workflow", "A simple RAW editing workflow", "Fix exposure, then colour, then crop."],
    ["/light/golden-hour", "Shooting in golden hour", "Low warm light shortly after sunrise and before sunset."],
  ] },
];

export function generateYearSamples(now = Date.now()) {
  const out = generateSamples(now);
  OLDER.forEach((b, bi) => {
    const d = new Date(now - b.daysAgo * DAY);
    const base = new Date(d.getFullYear(), d.getMonth(), d.getDate(), b.hour).getTime();
    b.pages.forEach(([path, title, snippet], i) => {
      out.push({
        id: `sample-y${bi}-${i}`, url: `https://${b.host}${path}`, title, time: base + i * 9 * MIN, snippet,
        parentId: b.parents[i] === null ? null : `sample-y${bi}-${b.parents[i]}`,
        tabId: null, hasShot: false, shotStatus: "sample (no screenshot)", sample: true, imported: false,
      });
    });
  });
  return out.sort((a, b) => a.time - b.time);
}
