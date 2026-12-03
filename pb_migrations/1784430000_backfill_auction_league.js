/// <reference path="../pb_data/types.d.ts" />
//
// Bind league-less official auctions to the league their picks already belong
// to. 1784160000_leagues.js backfilled `auctions.league` once, at migration
// time; any official auction imported afterwards kept an empty relation, and
// no importer sets the field. That was invisible until history became
// league-scoped (`historyAuctionFilter` in src/lib/league-history.ts), which
// drops a non-external official auction whose league is unset — so imported
// pick history silently vanished from Draft History, from the value model's
// comps, and from the mock-draft manager profiles.
//
// The league is derived, never named: every pick carries a fantasy_team_id,
// and fantasy_teams.league was bound by the same 1784160000 backfill. An
// auction whose picks disagree about the league, or that has no picks at all,
// is left alone rather than guessed at.

migrate((app) => {
  const auctions = app.findRecordsByFilter(
    "auctions",
    "league = '' && type = 'official'",
    "id",
    0,
    0
  );

  // team id -> league id, resolved once per team.
  const teamLeague = {};
  function leagueOfTeam(teamId) {
    if (!teamId) return "";
    if (Object.prototype.hasOwnProperty.call(teamLeague, teamId)) {
      return teamLeague[teamId];
    }
    let league = "";
    try {
      league = app.findRecordById("fantasy_teams", teamId).getString("league");
    } catch (_) {
      // A pick pointing at a deleted team tells us nothing.
      league = "";
    }
    teamLeague[teamId] = league;
    return league;
  }

  for (const auction of auctions) {
    // External comp boards are league-less on purpose: `external = true &&
    // league = ""` is the lane that keeps another league's board out of this
    // one while still letting it price comps. Binding one would put it in the
    // auctions list and the one-per-year history collapse.
    if (auction.getBool("external")) continue;

    const picks = app.findRecordsByFilter(
      "draft_picks",
      "auction_id = {:auctionId}",
      "id",
      0,
      0,
      { auctionId: auction.id }
    );

    const candidates = [];
    for (const pick of picks) {
      const league = leagueOfTeam(pick.getString("fantasy_team_id"));
      if (league && candidates.indexOf(league) === -1) candidates.push(league);
    }
    // Exactly one league, or we do not know which one this board was.
    if (candidates.length !== 1) continue;

    // The league must still exist before we point a relation at it.
    try {
      app.findRecordById("leagues", candidates[0]);
    } catch (_) {
      continue;
    }

    auction.set("league", candidates[0]);
    app.save(auction);
  }
}, () => {
  // Intentionally irreversible. Clearing `auctions.league` again cannot tell
  // the rows this migration bound from the ones that were always bound, and
  // emptying a legitimate relation would hide a league's own history. Roll
  // back from the pre-migration backup instead.
});
