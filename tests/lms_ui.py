import re
"""Playwright UI checks for the LMS pages. Needs the server running on :3000 with the sample course seeded
and an admin account (see docs/LMS_TEST_REPORT.md). Run: python3 tests/lms_ui.py"""
import sys, time, json
from playwright.sync_api import sync_playwright

BASE = "http://localhost:3000"
CODE = "UIFREE" + str(int(time.time()))
results = []
def check(name, ok, info=""):
    results.append((name, bool(ok), info)); print(("PASS " if ok else "FAIL ") + name + (" — " + str(info) if info and not ok else ""))

with sync_playwright() as p:
    b = p.chromium.launch()
    ctx = b.new_context(viewport={"width": 1280, "height": 900})
    pg = ctx.new_page()
    errors = []
    pg.on("pageerror", lambda e: errors.append(str(e)))
    pg.on("console", lambda m: errors.append(m.text) if m.type == "error" and "fonts.g" not in m.text and "403" not in m.text and "Failed to load resource" not in m.text else None)
    def go(h):
        pg.goto(BASE + "/" + h); pg.wait_for_timeout(300)
        try: pg.click("#splashSkip", timeout=1500)
        except Exception: pass
        pg.wait_for_timeout(500)

    go("#/")
    check("home renders existing hero", pg.locator("h1").first.inner_text() != "")
    check("existing nav intact (Shop, About, Contact)", all(pg.locator(f'#mainNav >> text={t}').count() for t in ["Shop", "About Us", "Contact Us"]))
    check("account icon present", pg.locator("#acctBtn").count() == 1)

    go("#/careers")
    pg.wait_for_selector("#lmsGrid .lms-course", timeout=8000)
    check("careers page keeps existing interest form", pg.locator("#careerForm").count() == 1)
    check("catalog shows sample course", "Illustration Foundations" in pg.locator("#lmsGrid").inner_text())
    pg.fill("#lmsQ", "zzzz"); check("catalog search filters", pg.locator("#lmsGrid .lms-course").count() == 0)
    pg.fill("#lmsQ", "")
    pg.click("#lmsGrid .lms-course h3 a"); pg.wait_for_selector(".lms-detail", timeout=8000)
    check("course detail shows curriculum + price", "Module" in pg.locator(".lms-detail").inner_text() and "$49" in pg.locator(".lms-side").inner_text())
    check("certificate fee shown ($20)", "$20" in pg.locator(".lms-side").inner_text())
    pg.screenshot(path="/tmp/ui_course.png")

    # anonymous enrol -> redirected to login
    pg.click('[data-lms="enrol"]'); pg.wait_for_selector("#loginForm", timeout=5000)
    check("enrol requires sign-in", "#/login" in pg.url)

    # register a student
    pg.click("text=Create an account"); pg.wait_for_selector("#regForm")
    email = f"ui{int(time.time())}@test.local"
    pg.fill("#rg_name", "Ui Student"); pg.fill("#rg_email", email); pg.fill("#rg_pw", "short")
    pg.click("#regForm button[type=submit]"); pg.wait_for_selector("#rgStatus .lms-note--error", timeout=5000)
    check("weak password rejected with message", True)
    pg.fill("#rg_pw", "Student-Pass-2026!"); pg.click("#regForm button[type=submit]")
    pg.wait_for_selector("#veForm", timeout=8000)       # a 6-digit code is emailed first
    check("register leads to the email verification screen", "#/verify-email" in pg.url)
    pg.fill("#ve_code", "000000"); pg.click("#veForm button[type=submit]"); pg.wait_for_selector("#veStatus .lms-note--error", timeout=5000)
    check("wrong code is rejected with a message", "not correct" in pg.locator("#veStatus").inner_text().lower())
    code = None
    for _ in range(20):
        txt = open("/tmp/ff-server.log", encoding="utf-8", errors="ignore").read()
        m = re.findall(r"To: " + re.escape(email) + r"\s+Subject:[^\n]*\n\n(?:[^\n]*\n)*?[^\n]*code is: (\d{6})", txt)
        if m: code = m[-1]; break
        time.sleep(0.5)
    check("verification code was emailed (dev console)", bool(code))
    pg.fill("#ve_code", code); pg.click("#veForm button[type=submit]")
    pg.wait_for_selector(".lms-detail", timeout=8000)   # returned to the course they tried to enrol in
    check("after register, returned to the course they wanted", "#/courses/" in pg.url)

    # enrol with paid course: no gateway -> message; coupon unavailable -> make via API as admin later
    go("#/courses/sample-illustration-foundations"); pg.wait_for_selector('[data-lms="enrol"]')
    pg.click('[data-lms="enrol"]'); pg.wait_for_selector("#enrolForm")
    pg.click("#enGo"); pg.wait_for_selector("#enStatus .lms-note--error", timeout=5000)
    check("paid enrol without gateway shows honest message", "not available" in pg.locator("#enStatus").inner_text().lower())
    pg.keyboard.press("Escape")

    # admin: create coupon via UI
    pg.click("#acctBtn"); pg.wait_for_timeout(400)
    pg.evaluate("fetch('/api/auth/logout',{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':window.FF_LMS.state.csrf},body:'{}'})"); pg.wait_for_timeout(500)
    go("#/login"); pg.fill("#li_email", "owner@fairyfolio.local"); pg.fill("#li_pw", "Owner-Dev-Pass-2026"); pg.click("#loginForm button[type=submit]")
    pg.wait_for_selector(".lms-tabs", timeout=8000)
    check("admin lands on console", "#/admin" in pg.url)
    go("#/admin/coupons"); pg.wait_for_selector('[data-lms="newCoupon"]'); pg.click('[data-lms="newCoupon"]'); pg.wait_for_selector("#admForm")
    pg.fill("#f_code", CODE); pg.fill("#f_discountValue", "100"); pg.click("#admForm button[type=submit]")
    pg.wait_for_selector(f"text={CODE}", timeout=8000)
    check("admin created a 100% coupon", True)
    go("#/admin/courses"); pg.wait_for_selector(".lms-table")
    check("admin lists courses", "Illustration Foundations" in pg.locator(".lms-table").inner_text())
    pg.click(".lms-table a >> text=Illustration"); pg.wait_for_selector(".lms-modblock", timeout=8000)
    check("admin course editor shows modules", pg.locator(".lms-modblock").count() >= 2)
    pg.screenshot(path="/tmp/ui_admin.png")
    for t in ["reviews", "students", "payments", "certificates", "settings", "audit", "overview"]:
        go(f"#/admin/{t}"); pg.wait_for_selector("#admBody >> :scope:not(:has(.loading))", timeout=8000)
        check(f"admin tab {t} renders", pg.locator("#admBody").inner_text().strip() != "")
    # sign out, student flow with coupon
    pg.evaluate("fetch('/api/auth/logout',{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':window.FF_LMS.state.csrf},body:'{}'})"); pg.wait_for_timeout(400)
    pg.reload(); pg.wait_for_timeout(800)
    pg.evaluate("sessionStorage.clear()")
    go("#/login"); pg.fill("#li_email", email); pg.fill("#li_pw", "Student-Pass-2026!"); pg.click("#loginForm button[type=submit]")
    try: pg.wait_for_selector(".lms-stats", timeout=8000)
    except Exception: print("DEBUG url", pg.url, pg.locator("main").inner_text()[:300]); raise
    go("#/courses/sample-illustration-foundations"); pg.wait_for_selector('[data-lms="enrol"]'); pg.click('[data-lms="enrol"]'); pg.wait_for_selector("#enrolForm")
    pg.fill("#en_code", CODE.lower()); pg.click("#enApply"); pg.locator("#enQuote dd >> text=$0.00").first.wait_for(timeout=5000)
    check("coupon quote shows 100% off", "$0.00" in pg.locator("#enQuote").inner_text())
    pg.click("#enGo"); pg.wait_for_selector(".lms-overall", timeout=8000)
    check("free enrolment lands in course outline", "#/learn/" in pg.url)
    check("lesson 2 locked in outline", pg.locator(".lms-row.is-locked").count() >= 1)
    pg.screenshot(path="/tmp/ui_outline.png")
    pg.click(".lms-rows a >> text=Welcome"); pg.wait_for_selector(".lms-player", timeout=8000)
    check("video lesson with no video shows placeholder", "coming soon" in pg.locator(".lms-player").inner_text().lower())
    # direct access to locked lesson via URL
    go("#/dashboard"); pg.wait_for_selector(".lms-stats")
    check("dashboard shows enrolled course", "Illustration Foundations" in pg.locator("main").inner_text())
    # student cannot open admin
    go("#/admin"); pg.wait_for_selector("text=Administrators only", timeout=8000); check("student blocked from admin UI", True)

    # public pages
    pub = ctx.new_page(); pub.goto(BASE + "/#/verify/FF-AAAA-BBBB-CCCC"); pub.wait_for_timeout(800)
    try: pub.click("#splashSkip", timeout=1500)
    except Exception: pass
    pub.wait_for_selector(".lms-verify--bad", timeout=8000); check("public verify page: unknown id", "Not found" in pub.locator(".lms-verify").inner_text())
    for r, t in [("privacy", "Privacy Policy"), ("terms", "Terms"), ("refund-policy", "Refund"), ("course-policy", "Course Policy"), ("certificate-policy", "Certificate Policy")]:
        pub.goto(BASE + f"/#/{r}"); pub.wait_for_timeout(500)
        check(f"legal page {r} flagged as draft", "Draft for owner review" in pub.locator("main").inner_text())

    # mobile
    m = b.new_context(viewport={"width": 390, "height": 800}, device_scale_factor=1).new_page()
    m.goto(BASE + "/#/careers"); m.wait_for_timeout(500)
    try: m.click("#splashSkip", timeout=1500)
    except Exception: pass
    m.wait_for_selector("#lmsGrid .lms-course", timeout=8000)
    m.click("#menuToggle"); m.wait_for_timeout(500)
    check("mobile drawer still opens", m.locator("#mainNav.open").count() == 1)
    check("mobile drawer has Account link", m.locator("#mainNav [data-account-link]").count() == 1)
    m.keyboard.press("Escape"); m.click("#menuToggle") if m.locator("#mainNav.open").count() else None
    sw = m.evaluate("document.documentElement.scrollWidth"); check("no horizontal scroll on mobile catalogue", sw <= 392, sw)
    m.screenshot(path="/tmp/ui_mobile.png")
    check("no JS errors", not errors, errors[:3])
    b.close()
bad = [r for r in results if not r[1]]
print(f"\n{len(results)-len(bad)}/{len(results)} UI checks passed"); sys.exit(1 if bad else 0)
