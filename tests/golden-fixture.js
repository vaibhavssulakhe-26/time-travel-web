// The golden search fixture (Prompt 6): pages and 1-3 word queries with the page each should find. Shared by several tests.
const P = (id, host, path, title, snippet, time = 1.7e12) => ({ id, url: `https://${host}${path}`, title, snippet, time });
export const G = [
  P("sd-start", "breadclub.example", "/guides/sourdough-starter", "How to build a sourdough starter in 7 days", "Feed equal weights of flour and water daily. Bubbles and a sweet sour smell mean it is alive."),
  P("sd-dense", "breadclub.example", "/troubleshooting/dense-crumb", "Why is my sourdough dense? Troubleshooting guide", "Under-proofing, a weak starter or too little water are the usual causes of a dense crumb."),
  P("loaf", "breadclub.example", "/recipes/country-loaf", "Beginner country loaf recipe", "500 g flour, 375 g water, 100 g sourdough starter, 10 g salt. Bake in a covered pot."),
  P("dutch", "kitchenwise.example", "/equipment/dutch-oven", "Do you need a Dutch oven for bread?", "A heavy lidded pot traps steam for a crisp crust."),
  P("bread-machine", "kitchenwise.example", "/reviews/bread-machine", "Bread machine reviews 2026", "We tested six machines for loaf shape, noise and crust settings."),
  P("lake-route", "trailmaps.example", "/routes/lake-ridge-3-day", "Lake Ridge 3-day circular route", "A 46 km circular walk over three days with two hut stays."),
  P("lake-fc", "weatherdesk.example", "/forecast/lake-ridge", "Lake Ridge 7-day mountain forecast", "Cold nights, showers likely on Thursday, clear on the ridge by Saturday."),
  P("hut", "huts.example", "/hut/north-col", "North Col Hut: availability and prices", "Dormitory beds from 32 per night. Booking opens 60 days ahead."),
  P("boots", "gearlab.example", "/reviews/trail-boots-2026", "Best trail boots tested: 2026 roundup", "We tested nine pairs over 120 km. The mid-weight leather pair won for grip."),
  P("pack", "gearlab.example", "/guides/packing-list", "Three-day hiking packing list", "Base layer, rain shell, headtorch, first aid kit. Boots should be broken in."),
  P("laptops", "pricewatch.example", "/compare/ultralight-vs-workhorse", "Ultralight 14 vs Workhorse 15: price comparison", "Ultralight 14 from 1,149; Workhorse 15 from 999 with 16 GB."),
  P("linux", "forumtalk.example", "/t/linux-support-laptops", "Which laptops run Linux well?", "Owners report suspend and webcam work out of the box."),
  P("idb", "devnotes.example", "/idb/transactions-explained", "IndexedDB transactions explained", "A transaction auto-commits when no requests are pending."),
  P("sw", "devnotes.example", "/extensions/service-worker-lifecycle", "Extension service workers: lifecycle and idle timeout", "Workers stop after about 30 seconds idle."),
  P("session", "devnotes.example", "/extensions/storage-session", "chrome.storage.session explained", "In-memory storage cleared when the browser closes."),
  P("docker", "devnotes.example", "/tools/docker-compose", "Docker compose tutorial for local development", "Define services in one file and start them together."),
  P("cosine", "codeforum.example", "/q/cosine-similarity-js", "Cosine similarity in plain JavaScript", "Dot product divided by the product of the vector lengths."),
  P("offscreen", "codeforum.example", "/q/canvas-offscreen-jpeg", "How do I downscale an image in a worker with OffscreenCanvas?", "Decode with createImageBitmap and draw into an OffscreenCanvas."),
  P("py-venv", "pydocs.example", "/tutorial/venv", "Python virtual environments", "Create an isolated environment for each project."),
  P("py-dec", "pydocs.example", "/tutorial/decorators", "Python decorators explained", "A decorator wraps a function to add behaviour."),
  P("snake", "reptiles.example", "/care/python-snake", "Python snake care guide", "Enclosure size, heat and feeding for a pet python."),
  P("closures", "jsguide.example", "/closures", "JavaScript closures", "A closure keeps access to its outer scope."),
  P("cafe", "cafemunster.example", "/hours", "Café Münster: opening hours", "Open every day from eight until late."),
  P("passport", "passportdesk.example", "/renew/steps", "Renewing a passport: step by step", "Send two photos and the old passport."),
  P("beds", "gardenpatch.example", "/plan/raised-beds", "Planning raised beds for a small garden", "Beds 1.2 m wide are easy to reach."),
  P("slugs", "gardenpatch.example", "/pests/slugs", "Keeping slugs off young plants", "Copper tape and beer traps help."),
  P("mar-plan", "marathonprep.example", "/plan/16-week", "A 16-week marathon plan for first-timers", "Three runs a week plus one long run."),
  P("mar-pace", "marathonprep.example", "/pace/calculator", "Marathon pace calculator", "Enter a target time to get splits per kilometre."),
  P("photo", "photoschool.example", "/basics/exposure-triangle", "The exposure triangle explained", "Aperture, shutter speed and ISO trade off."),
  P("guitar", "guitarlab.example", "/start/first-chords", "Your first five guitar chords", "Em, Am, C, G and D cover hundreds of songs."),
];
export const Q = [
  ["sourdough starter", "sd-start"], ["dense crumb", "sd-dense"], ["dutch oven", "dutch"], ["lake ridge forecast", "lake-fc"],
  ["north col hut", "hut"], ["boots", "boots"], ["linux laptops", "linux"], ["indexeddb transactions", "idb"], ["service worker", "sw"],
  ["cosine", "cosine"], ["cafe munster", "cafe"], ["python decorators", "py-dec"], ["python snake", "snake"], ["marathon pace", "mar-pace"],
  ["bread machine", "bread-machine"], ["devnotes docker", "docker"], ["closures", "closures"],
  ["sourdogh starter", "sd-start"],   // typo left unfixed: the right word still finds it
  ["pythn decorators", "py-dec"],     // typo left unfixed
];

