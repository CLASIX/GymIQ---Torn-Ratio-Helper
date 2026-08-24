<div style="line-height: 1.5;">
  <p>
    <span style="font-size: 24px;"><strong>GymIQ v5.2.0</strong></span><br>
    <em>Live gym ratio analysis, always-on training guidance, and weekly energy tracking.</em>
  </p>

  <hr>

  <p><strong>What is GymIQ?</strong></p>
  <p>GymIQ is a lightweight Torn userscript that reads the four battle stats shown on the gym page and turns them into clear ratio health, specialist-gym stat checks, and an always-available Train Next recommendation.</p>

  <p><strong>Main features</strong></p>
  <p style="margin-left: 12px;">
    &bull;&nbsp; Baldr, Hank, and custom ratio support.<br>
    &bull;&nbsp; Preferred targets of Baldr 100:80:72:72 and Hank 100:80:80:28 maximum.<br>
    &bull;&nbsp; Always-on Train Next guidance whenever all four stats are available.<br>
    &bull;&nbsp; A+ maintenance guidance, so the recommendation does not disappear when your build is balanced.<br>
    &bull;&nbsp; Specialist-gym stat-rule checks with safety-margin warnings.<br>
    &bull;&nbsp; Persistent weekly gym-energy counter.<br>
    &bull;&nbsp; Automatic energy reset every Sunday at 18:00 Torn City Time.<br>
    &bull;&nbsp; Automatic panel refresh after an observed gym train.<br>
    &bull;&nbsp; Fixed-period stat history, What-If calculator, and plain-text export.<br>
    &bull;&nbsp; Dark and light themes with a compact responsive Overview.<br>
    &bull;&nbsp; No API key required.
  </p>

  <p><strong>How Train Next works</strong></p>
  <p>GymIQ first protects specialist-gym stat requirements, then handles target deficits and overages. When your build reaches A+, the recommendation remains visible:</p>
  <p style="margin-left: 12px;">
    &bull;&nbsp; <strong>Baldr and Custom:</strong> train the selected high stat to begin the next ratio cycle.<br>
    &bull;&nbsp; <strong>Hank:</strong> build a medium-stat buffer before raising the high stat, helping protect the opposite combination-gym ratio during the next cycle.
  </p>
  <p>If Torn has not loaded all four stats, GymIQ shows unavailable data instead of guessing.</p>

  <p><strong>Weekly energy tracker</strong></p>
  <p>GymIQ counts energy decreases it observes while the userscript is active on Torn's gym page. The total persists across reloads and resets automatically every Sunday at 18:00 TCT. A confirmation-protected manual reset is available in Settings.</p>
  <p><em>The tracker is observational: it cannot reconstruct energy spent before installation, while inactive, or away from the gym page.</em></p>

  <p><strong>Important specialist-gym note</strong></p>
  <p>GymIQ checks Torn's published battle-stat ratio rules only. It cannot detect whether you unlocked the prerequisite gym or purchased the specialist-gym membership. An <strong>Eligible</strong> result means your stats pass the rule; it does not confirm actual access.</p>

  <p><strong>Privacy and compatibility</strong></p>
  <p style="margin-left: 12px;">
    &bull;&nbsp; Settings, history, and energy totals are stored locally in userscript or browser storage.<br>
    &bull;&nbsp; GymIQ does not send your stat data to an external service.<br>
    &bull;&nbsp; Runs on <code>https://www.torn.com/gym.php</code>.<br>
    &bull;&nbsp; TornPDA users should set injection time to <strong>END</strong> where supported.
  </p>

  <p><strong>What changed in v5.2.0?</strong></p>
  <p style="margin-left: 12px;">
    &bull;&nbsp; Train Next no longer disappears at A+.<br>
    &bull;&nbsp; Added balanced-cycle recommendations for Baldr, Hank, and Custom ratios.<br>
    &bull;&nbsp; Added fine-tuning guidance for small deficits and mild overages inside the healthy tolerance band.<br>
    &bull;&nbsp; Updated recommendation wording so balanced builds never display Need +0.<br>
    &bull;&nbsp; Updated the Info and Settings tabs to explain the new logic.<br>
    &bull;&nbsp; Expanded the automated suite to 36 passing tests.
  </p>

  <p><strong>Install and source</strong></p>
  <p>
    <a href="https://greasyfork.org/en/scripts/568580-gymiq">Install GymIQ from Greasy Fork</a><br>
    <a href="https://github.com/CLASIX/GymIQ---Torn-Ratio-Helper">View GymIQ on GitHub</a>
  </p>

  <p>Refresh Torn's gym page once after installing or updating.</p>
</div>
