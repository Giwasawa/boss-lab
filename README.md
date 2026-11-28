# Boss Lab dashboard

The web page for the [Boss Lab](https://github.com/Giwasawa/osrs-boss-lab-plugin)
RuneLite plugin: <https://giwasawa.github.io/boss-lab/>

Paste the run data the plugin copies and get drop odds, a drymometer, personal bests
and a per-run breakdown of time, loot and supplies. Doom of Mokhaiotl is the boss
covered today.

## How to use it

1. In RuneLite, open the Boss Lab side panel and click **Copy run data**.
2. Click **Open dashboard**.
3. Press Ctrl+V on the page.

## Privacy

Everything runs in your browser. The page uploads nothing, has no backend, no
accounts, no analytics and no cookies, and makes no requests except for its own
files. Nothing is kept on your device unless you tick "Remember", and "Forget
everything" removes it.

The page is built to hold to that:

- a Content-Security-Policy that allows only the page's own files
- no libraries, fonts or images from other sites: the charts are drawn by hand, and the
  font and icons are served from here
- pasted data is parsed line by line, checked field by field, and written to the page
  as text only

## What is here

| Path | What it is |
|---|---|
| `site/` | the page: `index.html`, `css/`, `js/`, the generated reference data and an invented sample |
| `site/js/core/` | boss-agnostic code: reading pasted data, odds maths, scoreboard history |
| `site/js/bosses/<id>/` | one boss: its import rules and its odds tables |
| `engine/` | the Python reference the JavaScript is a port of |
| `bosses/<id>/spec.yaml` | drop rates and ids, the single source of truth |
| `tools/build_site_data.py` | generates `site/data/<id>.json` from the spec |

Another boss slots in as `bosses/<id>/`, `site/js/bosses/<id>/`, `site/data/<id>.json`
and a sample.

## Tests

```
pip install -r engine/requirements.txt
python -m unittest engine.tests.test_site_parity -v
```

The Python engine is the reference. The test runs it and the JavaScript port on the
same cases and compares every value of every table to the fourth decimal. The cases
cover plugin 0.2.1, 0.3.0 and 0.3.1 records, a skipped chest, a new personal best, a
death, and a scoreboard baseline. The site only deploys when this passes.

All test and sample data is invented. No real player's log is in this repository.

To look at the page locally: `cd site && python3 -m http.server`, then open
<http://localhost:8000>.

## Credits

Drop rates, item names and tradeability from the
[Old School RuneScape Wiki](https://oldschool.runescape.wiki), available under
[CC BY-NC-SA](https://creativecommons.org/licenses/by-nc-sa/3.0/).

The images in `site/img/` are Old School RuneScape artwork, the property of Jagex Ltd,
copied from the wiki and scaled down. They are not covered by this repository's BSD
licence; see `site/img/CREDITS.txt`.

A fan project, free and non-commercial. Not affiliated with or endorsed by Jagex.
Old School RuneScape is a trademark of Jagex Ltd. BSD 2-Clause licensed.
