"""Build the 'idea' pages (one per occasion people search for) from index.html's own head, styles,
analytics and footer, so they look like the homepage and stay in step with it. Re-run after editing
index.html's head or footer:  python3 tools/make-idea-pages.py

HOW TO CHANGE THIS SAFELY (2026-11-17). index.html grew a home-page-only i18n layer and its own
hreflang cluster, and the idea pages grew per-page share cards, per-page alternates and the /make/
CTA. For a while this generator had drifted far enough that running it would have undone five
shipped things at once -- per-page og:image, per-page hreflang, the /make/ CTA, the seven-link
footer Ideas list (for non-English visitors), and the page's own title and <html lang> on a
non-English browser. It no longer does, but the only way to know that is to MEASURE it:

    rm -rf /tmp/ideagen && mkdir -p /tmp/ideagen/tools
    cp index.html /tmp/ideagen/ && cp tools/make-idea-pages.py /tmp/ideagen/tools/
    for f in pregnancy-announcement-puzzle birthday-puzzle new-puppy-puzzle surprise-trip-puzzle; do
      cp $f.html /tmp/ideagen/; done        # <-- copy the LIVE pages in too, or the
    cd /tmp/ideagen && python3 tools/make-idea-pages.py   #     hreflang guard cannot run
    for f in pregnancy-announcement-puzzle birthday-puzzle new-puppy-puzzle surprise-trip-puzzle; do
      diff ~/PhuzzlesAppWebsite/$f.html $f.html; done

Copying the four live pages in is not cosmetic: the un-shipping guard in page() compares the doc it
is about to write against the file already on disk, so in a sandbox that holds only index.html it is
silently inert and the sandbox would pass a run that deletes things from the real site.

Run it in that sandbox FIRST, every time, and read the diff before you let it near the site. As of
2026-11-17 the only expected diffs are two additions: the unused .make rule (the whole of
index.html's stylesheet is copied on purpose, so the pages stay in step visually) and a /daily/
footer link the live pages predate.

THAT LIST IS STALE. The drift was measured on 2026-12-03 and it DELETED things; (a) below is now
fixed, so a run un-ships nothing, but a run is still not a no-op:
  (a) FIXED 2026-12-03 (evening). `alts` had never been filled in for birthday-puzzle,
      new-puppy-puzzle or surprise-trip-puzzle, although tools/make-ja-idea-pages.mjs built Japanese
      counterparts for all three and someone added the hreflang to the live pages by hand. Generated
      output for those three carried ZERO `rel="alternate"` links against 3 live ones each, so a run
      SILENTLY UN-SHIPPED per-page hreflang on three live pages -- and printed "wrote". The three
      `alts` tuples are now filled from what the live pages actually carry (verified reciprocal: each
      /ja/ page points back), and page() now refuses to write any page whose live file holds an
      alternate the generated doc does not. That guard is mutation-tested two ways (alts dropped,
      alts path typo'd): both exit 1 with the live file byte-identical, and an unmutated run in the
      same harness exits 0.
  (b) STILL TRUE, and it is an addition, not a deletion. index.html's gtag block gained the one-hop
      `phz_ref` referrer reader in 3c5c426, so a run also rewrites every idea page's analytics config
      -- the whole of each page's remaining 13-line diff, on all four, with nothing else in it. It is
      an improvement and it is what this generator is for (the pages track index.html's head), but no
      forward targets an idea page (/get/'s desktop branch goes to "/", /solve/ /puzzle/ /today/ go to
      /solve/<id>), so on THESE pages the reader is inert parity, not an attribution fix. Nobody has
      asked for it, and it is not what an "apply one description" run intends -- so if you run this to
      apply an edit, expect it and say so in the commit.
Live-page diff on 2026-12-03 after the fix: 13 differing lines on each of the four, all of it (b).
Before the fix: pregnancy 13, the other three 16. Which is why the 2026-12-03 description fix to
surprise-trip-puzzle below was applied to the HTML BY HAND and mirrored into this file, rather than by
running the generator -- and why the sandbox check that matters is that the generated
`name="description"` is byte-identical to the live one (it is, on all four, verified that day).

COVERAGE GAP: three of the seven live idea pages -- gender-reveal-puzzle, christmas-gift-reveal-puzzle
and engagement-announcement-puzzle -- are NOT built here. This generator will not touch them, but it
also will not carry an index.html head change into them. They drift on their own."""
import re, html, pathlib, sys

# Name the pages to write (python3 tools/make-idea-pages.py digital-valentine-card) and the rest are left alone.
ONLY = set(sys.argv[1:])

ROOT = pathlib.Path(__file__).resolve().parent.parent
src = (ROOT / "index.html").read_text()
head_end = src.index("</head>")
head = src[:head_end]

# index.html's <head> carries two things that belong to the HOME PAGE alone. Both have to come out
# before anything is spliced in, or this generator silently un-ships work that has already shipped.
#
# (a) The home page's hreflang cluster points at phuzzles.app/ and its /ja/ /fr/ /es/ /de/ /pt/
#     translations -- translations of the HOME PAGE. Copied onto an idea page it declares that idea
#     page an alternate of the home page, and it overwrites the page's own cluster. Each idea page
#     states its real alternates itself, via ALTS below.
head, n = re.subn(r'  <!-- lang-alternates:.*?  <!-- /lang-alternates -->\n', "{ALTS}", head, flags=re.S)
assert n == 1, "index.html's lang-alternates block moved or changed shape -- re-read it before running"

# (b) The home page's i18n layer. Its dictionaries are keyed to the home page's element ids, and it
#     ends with `document.documentElement.lang = lang; document.title = d.title`. On an idea page it
#     would retitle the page with the HOME PAGE's localised title and rewrite <html lang> for any
#     visitor whose browser is not English, while canonical and og:url still name this page's
#     English URL -- content in one language under another language's address. That is exactly the
#     bug found live on /make/ and fixed on 2026-11-17. Do not re-import it.
head, n = re.subn(r"<script>\n// i18n\..*?\n</script>\n", "", head, flags=re.S)
assert n == 1, "index.html's i18n <script> moved or changed shape -- re-read it before running"

style_end = head.index("  </style>")
header = re.search(r'    <header class="bar">.*?</header>\n', src, re.S).group(0)
footer = re.search(r'    <footer>.*?</footer>\n', src, re.S).group(0)

# With the i18n script gone the data-i18n* hooks are dead attributes; strip them so the markup says
# what it does. The footer's "Ideas:" list is the one that matters: as data-i18n="footIdeasList" the
# script replaces all seven idea links with the home page's two-link localised list, so every
# non-English visitor loses five of the internal links these pages exist to carry.
header = re.sub(r' data-i18n(?:-label|-alt|-html)?="[^"]*"', "", header)
footer = re.sub(r' data-i18n(?:-label|-alt|-html)?="[^"]*"', "", footer)
footer = footer.replace('<p class="ideas"><span>Ideas:</span> <span>', '<p class="ideas">Ideas: ')
footer = footer.replace("</span></p>", "</p>")
# No puffin on an idea page, so no puffin credit. A regex, and a loud assert: as a literal string
# match this silently stopped working the day index.html added data-i18n="credit" to the line.
footer, n = re.subn(r"^ *<p>Puffin photo by Fred Yost[^\n]*</p>\n", "", footer, flags=re.M)
assert n == 1, "the puffin credit line moved or changed wording -- check the footer before running"

EXTRA_CSS = """
    /* idea pages */
    .idea { max-width: 720px; margin-inline: auto; padding-block: 48px 72px; }
    .idea h1 { font: 700 var(--t-h1)/1.08 'Archivo', system-ui, sans-serif; letter-spacing: -0.02em; margin: 0 0 18px; }
    .idea .lede { font-size: var(--t-lg); color: var(--muted); margin: 0 0 32px; }
    .idea h2 { font: 700 1.6rem/1.2 'Archivo', system-ui, sans-serif; margin: 44px 0 14px; }
    .idea ol { padding-left: 1.2em; }
    .idea li { margin: 0 0 14px; }
    .idea li b { color: var(--paper); }
    .idea .tip { background: var(--panel); border: 1px solid var(--line); border-left: 3px solid var(--coral); border-radius: 14px; padding: 16px 18px; margin: 28px 0; }
    .idea .stores { margin-top: 28px; }
    .idea a { color: var(--teal); }
    /* The one thing to do on the page, and it sits in the first screen: measured 2026-11-11, the
       first tappable element used to be 1,671px down a 2,212px page, so a visitor from a pin saw
       a headline and a paragraph and nothing to do. Action first, explanation under it. */
    .try { margin: 0 0 10px; }
    .try p { font-size: var(--t-sm); color: var(--muted); margin: 12px 0 0; }
    .try a { display: inline-flex; align-items: center; min-height: 44px; padding: 0 20px;
      border: 1px solid var(--line); border-radius: 12px; color: var(--teal); font-size: var(--t-body);
      text-decoration: none; }
    .try a:hover { border-color: var(--teal); }
    .try a:focus-visible { outline: 2px solid var(--teal); outline-offset: 3px; }
"""

FROM = {"pregnancy-announcement-puzzle": "pregnancy", "birthday-puzzle": "birthday",
        "new-puppy-puzzle": "puppy", "surprise-trip-puzzle": "trip",
        "digital-valentine-card": "valentine", "imessage-picture-puzzle": "imessage",
        "hidden-message-puzzle": "hidden"}

# crumb: the breadcrumb when the slug does not read as words. try_html, css: this page's own first block.
# ct: the App Store campaign token. banner: Apple's "Get" bar at the top of the page in Safari on an iPhone.
def page(slug, title, desc, h1, lede, body, og_image, alts=(), crumb=None, try_html=None, css="", ct=None, banner=False):
    if ONLY and slug not in ONLY: return
    h = head[:style_end] + EXTRA_CSS + css + head[style_end:]
    if banner: h = h.replace("  <title>", '  <meta name="apple-itunes-app" content="app-id=6766833614" />\n  <title>', 1)
    h = re.sub(r"<title>.*?</title>", f"<title>{html.escape(title)}</title>", h)
    h = re.sub(r'<meta name="description" content="[^"]*" />', f'<meta name="description" content="{html.escape(desc)}" />', h)
    h = re.sub(r'<link rel="canonical" href="[^"]*" />', f'<link rel="canonical" href="https://phuzzles.app/{slug}" />', h)
    h = re.sub(r'<meta property="og:url" content="[^"]*" />', f'<meta property="og:url" content="https://phuzzles.app/{slug}" />', h)
    h = re.sub(r'<meta property="og:title" content="[^"]*" />', f'<meta property="og:title" content="{html.escape(h1)}" />', h)
    h = re.sub(r'<meta property="og:description" content="[^"]*" />', f'<meta property="og:description" content="{html.escape(desc)}" />', h)
    # Each idea page has its own share card, drawn for its own occasion. The home page's og-card.jpg
    # is not a stand-in for it: a pregnancy announcement shared to a group chat has to preview as one.
    h = re.sub(r'<meta property="og:image" content="[^"]*" />',
               f'<meta property="og:image" content="https://phuzzles.app/img/{og_image}" />', h)
    # This page's own alternates, in the slot the home page's cluster was removed from. A page with
    # no translation yet declares none -- an hreflang pointing nowhere is worse than its absence.
    if alts:
        rows = [f'  <link rel="alternate" hreflang="en" href="https://phuzzles.app/{slug}" />']
        rows += [f'  <link rel="alternate" hreflang="{lg}" href="https://phuzzles.app/{path}" />'
                 for lg, path in alts]
        rows.append(f'  <link rel="alternate" hreflang="x-default" href="https://phuzzles.app/{slug}" />')
        h = h.replace("{ALTS}", "\n".join(rows) + "\n")
    else:
        h = h.replace("{ALTS}", "")
    h = h.replace('  <link rel="preload" as="image" href="/img/puffin-960.jpg" />\n', "")
    # A per-page breadcrumb so the intent pages show "Phuzzles › <page>" in search,
    # not a bare URL. The crumb is the slug read as words; nothing invented.
    words = slug.replace("-", " ")
    crumb = crumb or words[0].upper() + words[1:]
    breadcrumb = ('  <script type="application/ld+json">{"@context":"https://schema.org",'
        '"@type":"BreadcrumbList","itemListElement":['
        '{"@type":"ListItem","position":1,"name":"Phuzzles","item":"https://phuzzles.app/"},'
        '{"@type":"ListItem","position":2,"name":"' + html.escape(crumb) + '",'
        '"item":"https://phuzzles.app/' + slug + '"}]}</script>\n')
    h = h.replace('id=rebelstudios.phuzzles.app"]}</script>\n',
                  'id=rebelstudios.phuzzles.app"]}</script>\n' + breadcrumb, 1)
    stores = """        <div class="stores">
          <a href="https://apps.apple.com/app/id6766833614" target="_blank" rel="noopener"><img src="/app-store-badge.svg" alt="Download on the App Store" /></a>
          <a href="https://play.google.com/store/apps/details?id=rebelstudios.phuzzles.app&amp;referrer=utm_source%3Dphuzzles.app%26utm_medium%3Didea_page%26utm_campaign%3D{slug}" target="_blank" rel="noopener"><img class="gp" src="/google-play-badge.png" alt="Get it on Google Play" /></a>
        </div>
        <p class="price">Free, with ads. <a href="/">How Phuzzles works</a></p>
""".replace("{slug}", slug)
    if ct: stores = stores.replace("/app/id6766833614", f"/app/id6766833614?ct={ct}")
    try_block = try_html or """      <div class="try">
        <a href="/today/?from={from}">Solve today's puzzle</a>
        <a href="/make/?from={from}">Make one now</a>
        <p>Try one before you send one. It works like the one you would send, and there is nothing
          to install.</p>
      </div>
""".replace("{from}", FROM[slug])
    doc = (h + "</head>\n<body>\n  <div class=\"wrap\">\n" + header + "\n    <main class=\"idea\">\n"
           f"      <h1>{h1}</h1>\n      <p class=\"lede\">{lede}</p>\n{try_block}{body}{stores}    </main>\n\n" + footer + "  </div>\n" + FORWARD.replace("{slug}", slug) + "</body>\n</html>\n")
    # Name the floor: these four are what going wrong looks like, so check them rather than trust the
    # strips above. Cheaper to fail here than to find it live.
    for bad, why in (("window.PHZ", "home page i18n layer leaked in"),
                     ("data-i18n", "dead i18n hook leaked in"),
                     ("{ALTS}", "hreflang placeholder was never filled"),
                     ):
        assert bad not in doc, f"{slug}: {why}"
    # og:image only. The JSON-LD below it keeps og-card.jpg on purpose: that block describes the
    # APP, at phuzzles.app/, not this page, so the app's own card is the right image there.
    # Caught by mutation-testing this check: asserting only that og_image was applied still passes
    # if og_image IS the home page's generic card, which is the failure being guarded against.
    assert og_image != "og-card.jpg", f"{slug}: needs its own share card, not the home page's"
    assert f'<meta property="og:image" content="https://phuzzles.app/img/{og_image}" />' in doc, slug
    assert doc.count('rel="canonical"') == 1 and f'rel="canonical" href="https://phuzzles.app/{slug}"' in doc
    # The only failure this generator has actually had: `alts` left empty for a page whose
    # translation shipped later, so a run DELETED three live hreflang links and printed "wrote".
    # The {ALTS} assert above cannot catch it -- it only fires when alts was passed at all. So
    # compare against what is on disk: a run may ADD an alternate, never drop one.
    live = ROOT / f"{slug}.html"
    if live.exists():
        alt_re = re.compile(r'<link rel="alternate"[^>]*>')
        lost = sorted(set(alt_re.findall(live.read_text())) - set(alt_re.findall(doc)))
        assert not lost, (f"{slug}: this run would DELETE live hreflang. Add it to `alts`:\n  "
                          + "\n  ".join(lost))
    (ROOT / f"{slug}.html").write_text(doc)
    print("wrote", slug + ".html", len(doc), "bytes")

FORWARD = """  <script>
    // Arrived from a tagged link (a pin, a post)? Pass its tags to Play so the install is credited to it.
    (function () {
      try {
        var q = new URLSearchParams(location.search), parts = [];
        ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content'].forEach(function (k) { var v = q.get(k); if (v) parts.push(k + '=' + v); });
        if (!q.get('utm_source')) return;
        if (!q.get('utm_campaign')) parts.push('utm_campaign={slug}');
        document.querySelectorAll('a[href*="play.google.com"]').forEach(function (a) {
          a.href = a.href.split('&referrer=')[0] + '&referrer=' + encodeURIComponent(parts.join('&'));
        });
      } catch (e) {}
    })();
  </script>
"""

SEND = """        <li><b>Send it.</b> Pick someone who has Phuzzles by their username, or start a group and send one puzzle to the whole family; everyone gets the same puzzle. Or send it as a link, from an iPhone or from Android, that opens in any phone's browser, so the person you send it to doesn't need the app. In a browser the board stops at 4&times;4. <a href="/imessage-picture-puzzle">How to send one on iMessage</a></li>
        <li><b>Wait.</b> You get a notification when it's solved.</li>
"""
KEPT = """      <h2>Worth knowing</h2>
      <p>Only the people you send it to can open it, or anyone you give its link to. Nothing goes on the public Feed unless you post it there yourself. A puzzle stays up until it's deleted. Do that in the app, or delete your account, and its photo goes too. If you made it in the browser, email the link to <a href="mailto:support@phuzzles.app">support@phuzzles.app</a> and we'll delete it.</p>
"""

page("pregnancy-announcement-puzzle",
     "A pregnancy announcement they have to solve | Phuzzles",
     "Send your pregnancy news as a photo puzzle. They see the picture, and the message hidden under it, only when the last piece lands. Free on iPhone and Android.",
     "A pregnancy announcement they have to solve",
     "Phuzzles scrambles the photo that carries your news. The people you send it to put it back together, and the message you folded underneath shows up only when the last piece lands. You send it as a link, so the people you send it to solve it in their browser, with nothing to install.",
     """      <h2>How to do it</h2>
      <ol>
        <li><b>Pick the photo.</b> The news should be in the picture: the scan, the test, tiny shoes, a shirt that says big sister. If one piece would give it away at a glance, choose a bigger puzzle.</li>
        <li><b>Pick the size.</b> 3&times;3 is quick. 6&times;6 takes a while, which is the point if you want to watch them work for it.</li>
        <li><b>Write the message.</b> Up to 200 characters, hidden until the puzzle is solved. &ldquo;Due in May&rdquo; is enough.</li>
""" + SEND + """      </ol>
      <p class="tip">Sending it to grandparents who won't install anything? Send it as a link. It opens in their browser and they solve it there, with nothing to install.</p>
""" + KEPT,
     og_image="og-pregnancy.jpg",
     alts=(("fr", "fr/annonce-de-grossesse-puzzle"), ("ja", "ja/ninshin-houkoku-puzzle")))

page("birthday-puzzle",
     "A birthday message they have to solve | Phuzzles",
     "Send a birthday photo as a puzzle with your message hidden underneath. They read it when the last piece lands. Free on iPhone and Android.",
     "A birthday message they have to solve",
     "A card gets opened, read and put down. A puzzle gets a few minutes of their attention first, and your message shows up only when they finish it. It goes as a link they open in any browser, so there is nothing for them to install.",
     """      <h2>How to do it</h2>
      <ol>
        <li><b>Pick the photo.</b> One they haven't seen, or one they've forgotten: the two of you ten years ago, their dog, the place you're taking them.</li>
        <li><b>Write the message.</b> Up to 200 characters, hidden until the puzzle is solved. Say the thing you'd skip in a text.</li>
        <li><b>Pick the size.</b> 3&times;3 for a quick smile; 6&times;6 if you want them busy for a while.</li>
""" + SEND + """      </ol>
      <p class="tip">Giving something you can't wrap, like tickets or a trip? Put a picture of it in the puzzle and the details in the message &mdash; there's <a href="/surprise-trip-puzzle">a whole page on doing that</a>.</p>
""" + KEPT, og_image="og-birthday.jpg",
     alts=(("ja", "ja/tanjoubi-puzzle"),))
page("new-puppy-puzzle",
     "A new puppy they have to solve | Phuzzles",
     "Send a photo of your new puppy as a puzzle. The people you send it to put it back together and meet the newest member of the family only when the last piece lands. Free on iPhone and Android.",
     "A new puppy they have to solve",
     "Phuzzles scrambles the photo of your new best friend. The people you send it to put it back together, and meet the puppy only when the last piece lands. Send it as a link and they meet the puppy in their browser, with nothing for them to install.",
     """      <h2>How to do it</h2>
      <ol>
        <li><b>Pick the photo.</b> The puppy, obviously &mdash; asleep in someone's arms, the first car ride, the whole litter if you're still choosing. If one piece gives the face away at a glance, choose a bigger puzzle.</li>
        <li><b>Pick the size.</b> 3&times;3 is quick. 6&times;6 takes a while, which is the point if you want to watch them work for it.</li>
        <li><b>Write the message.</b> Up to 200 characters, hidden until the puzzle is solved. &ldquo;Meet Biscuit&rdquo; is enough.</li>
""" + SEND + """      </ol>
      <p class="tip">Sending it to grandparents who won't install anything? Send it as a link. It opens in their browser and they solve it there, with nothing to install.</p>
""" + KEPT, og_image="og-puppy.jpg",
     alts=(("ja", "ja/koinu-okaeri-puzzle"),))

page("surprise-trip-puzzle",
     "A surprise trip they have to solve | Phuzzles",
     "Reveal a surprise trip as a photo puzzle. They find out where they are going when the last piece lands, with the dates underneath. Free on iPhone and Android.",
     "A surprise trip they have to solve",
     "The photo is the answer to &ldquo;where are we going?&rdquo; Phuzzles scrambles it, so they work the answer out a piece at a time, and the dates you folded underneath appear when the last piece lands. You send it as a link that opens in any browser, so the people you send it to do not need the app.",
     """      <h2>How to do it</h2>
      <ol>
        <li><b>Pick the photo that names the place.</b> Not a beach: the beach. The castle, the stadium, the cabin you booked, the sign at the trailhead, the boarding pass with the airport code still on it. If a stranger couldn't tell where it is, neither can they.</li>
        <li><b>Then make it harder, not easier.</b> A landmark gives itself away from one corner piece, so go 6&times;6 and let them sit with it. Keep 3&times;3 for a photo that only means anything once it's whole.</li>
        <li><b>Put the details in the message.</b> Up to 200 characters, hidden until the puzzle is solved: the dates, who else is coming, what to pack, whether they need to ask for the week off.</li>
""" + SEND + """      </ol>
      <p class="tip">Telling a whole family at once? Send it to a group. Everyone gets the same puzzle at the same time, so nobody hears it secondhand.</p>
      <h2>What it won't do</h2>
      <p>There is no scheduled send and no timer: a puzzle goes the moment you send it. If it has to land on a particular morning, send it that morning.</p>
""" + KEPT, og_image="og-trip.jpg",
     alts=(("ja", "ja/surprise-ryokou-puzzle"),))

ROW = """
    .try .row { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; }
    .try .badge { border: 0; border-radius: 8px; padding: 0; }
    .try .badge img { height: 44px; width: auto; }
"""

# Written 2026-12-28 for a search we already showed up for with nothing to say: Google was putting the homepage 9th
# for "how to send puzzle pictures on imessage", and its suggestions carry six wordings of the same question.
page("imessage-picture-puzzle",
     "How to send a picture puzzle on iMessage | Phuzzles",
     "Turn a photo into a puzzle and drop it in the chat as a link. They put it back together in their browser, so it works on a green bubble too. Free.",
     "How to send a picture puzzle on iMessage",
     "Messages can't scramble a photo on its own. Make the puzzle in Phuzzles and drop it in the chat as a link: they drag your picture back together in their browser, and your note is waiting underneath.",
     """      <h2>On your iPhone</h2>
      <ol>
        <li><b>Pick a photo.</b> Open Phuzzles (the first time, you make an account), tap Send, and choose one or take one.</li>
        <li><b>Tap &ldquo;Send as a link.&rdquo;</b> It's on the next screen. You don't have to add them as a friend first.</li>
        <li><b>Write the note and pick the size.</b> The note is up to 200 characters and stays hidden until the picture is whole. 3&times;3 is quick. 4&times;4 takes some looking, and it's as big as a board gets in a browser.</li>
        <li><b>Send it, then tap Messages.</b> The share sheet comes up with the link already in it. Pick the chat.</li>
      </ol>
      <h2>On a Mac, or without the app</h2>
      <p>Go to <a href="/make/?from=imessage">phuzzles.app/make</a> and sign in with Google. Choose a photo, write the note, press Make the link, and copy it into the chat.</p>
      <h2>What they see</h2>
      <p>A link, never the photo. The preview is the same for every puzzle, so nobody gets yours early by glancing at the chat. They open it, drag the pieces into place or tap two to swap them, and when the picture is whole your note is there with it.</p>
      <p>In a group chat one link is enough. Everybody gets their own board, so the fastest person doesn't spoil it for the rest.</p>
      <h2>What it won't do</h2>
      <p>It doesn't play inside the message bubble. There is no iMessage app here, only a link that opens in the browser, which is also why it works in a green-bubble chat, on Android and in WhatsApp.</p>
      <h2>Worth knowing</h2>
      <p>Anyone who has the link can open the puzzle, including anyone it gets forwarded to. It isn't on the public Feed, and the link doesn't expire. To take one down, delete it in the app and its photo goes too. If you made it in the browser, email the link to <a href="mailto:support@phuzzles.app">support@phuzzles.app</a> and we'll delete it.</p>
""", og_image="og-imessage.jpg", crumb="iMessage picture puzzle", css=ROW, ct="imessage", banner=True,
     try_html="""      <div class="try">
        <div class="row">
          <a class="badge" href="https://apps.apple.com/app/id6766833614?ct=imessage_top" target="_blank" rel="noopener"><img src="/app-store-badge.svg" alt="Download on the App Store" /></a>
          <a href="/make/?from=imessage">Make one in your browser</a>
        </div>
        <p>Free, with ads. The app tells you when somebody finishes it. In the browser you sign in with
          Google first, and the link works the same way.</p>
      </div>
""")

page("digital-valentine-card",
     "A free digital valentine card they have to solve | Phuzzles",
     "Send a valentine as a photo puzzle. They put the picture back together, then your note appears. Free, sent as a link, nothing for them to install.",
     "A digital valentine they have to solve",
     "You pick a photo and write a note. Phuzzles cuts up the photo, hides the note under it, and gives you a link. Whoever opens it can't read a word until they've put the picture back together, in their browser, with nothing to install.",
     """      <h2>How to do it</h2>
      <ol>
        <li><b>Skip the hearts.</b> Anybody could have sent hearts. Use a photo only the two of you would get: the tent that leaked, or the dog on your side of the bed.</li>
        <li><b>Write the note.</b> Up to 200 characters, hidden until the puzzle is solved. Stuck? Say what happened five minutes after the photo was taken.</li>
        <li><b>Pick the size.</b> 3&times;3 if they'll open it at work. 4&times;4 if you want them to sit down with it, and that's as big as it gets in a browser.</li>
        <li><b>Send it.</b> As a link, <a href="/imessage-picture-puzzle">in iMessage</a> or wherever you two talk. If they have Phuzzles, you can send it to their username instead.</li>
        <li><b>Wait.</b> Send it from the app and you get a notification when they finish.</li>
      </ol>
      <p class="tip">Want it there on the morning of the 14th? There's no scheduled send, but the link doesn't expire. Make it the night before, keep the link in your notes, and paste it when you wake up.</p>
      <h2>It doesn't have to be romantic</h2>
      <p>Photograph the valentine your kid made and send it to the grandparents, with the kid's own words as the note. Or drop one link in the group chat: everybody gets their own board.</p>
""" + KEPT, og_image="og-valentine.jpg", css=ROW, ct="valentine", banner=True,
     try_html="""      <div class="try">
        <div class="row">
          <a href="/make/?from=valentine">Make one now</a>
          <a href="/today/?from=valentine">Solve today's puzzle</a>
        </div>
        <p>Making one takes a Google sign-in and a photo. Opening one takes neither, so try today's
          first if you want to see what they'll get.</p>
      </div>
""")

# Written 2026-12-28: Google's own suggestions carry "puzzle maker with hidden message", "create puzzle with hidden
# message" and "custom puzzle with hidden message". Most of the people typing "hidden message puzzle" want a printable
# word search, so the page says early that this is not one.
page("hidden-message-puzzle",
     "Make a puzzle with a hidden message, free | Phuzzles",
     "Pick a photo, write a note, send the link. They put the picture back together and your note appears. Free, in the browser, nothing to print.",
     "Make a puzzle with a hidden message",
     "Pick a photo and write a note. Phuzzles cuts up the photo, tucks the note underneath and gives you a link. They get to read it when the picture is whole again.",
     """      <h2>How to do it</h2>
      <ol>
        <li><b>Let the photo ask and the note answer.</b> The dog in a bow tie, and the note says why. If the photo gives it away, the note has nothing left to do.</li>
        <li><b>Write the note.</b> Up to 200 characters, so about two sentences.</li>
        <li><b>Pick the size.</b> 3&times;3 if you can't wait. 4&times;4 if they should have to work for it, and that's as big as a board gets in a browser.</li>
        <li><b>Send the link.</b> <a href="/imessage-picture-puzzle">In iMessage</a>, in WhatsApp, in an email. It opens in their browser, with nothing to install.</li>
      </ol>
      <h2>What to hide</h2>
      <p><b>A question.</b> &ldquo;Will you be my bridesmaid?&rdquo; under the two of you at eleven, with the haircuts.</p>
      <p><b>The next clue.</b> Photograph the hiding place from too close, and let the note say what to look for once they're standing there. When they've found it, send the next link. That's a treasure hunt with nothing to cut out.</p>
      <p><b>The time and the place.</b> The menu in pieces, and &ldquo;Friday, 7:30, wear the good shoes&rdquo; underneath.</p>
      <h2>What it isn't</h2>
      <p>It isn't a word search or a cipher, and there's nothing to print. It's a photo in pieces, solved on a phone or a laptop.</p>
      <p>It's for surprises, not secrets. Somebody who knows their way around a browser could dig the note out without moving a piece, so don't put a password in there.</p>
""" + KEPT, og_image="og-hidden.jpg", css=ROW, ct="hidden", banner=True,
     try_html="""      <div class="try">
        <div class="row">
          <a href="/make/?from=hidden">Make one now</a>
          <a href="/today/?from=hidden">Solve today's puzzle</a>
        </div>
        <p>Making one takes a Google sign-in and a photo. Opening one takes neither, so try today's
          first if you want to see what they'll get.</p>
      </div>
""")
