// Package catalog defines the built-in OrbitalSMP moderation ladder.
package catalog

import modlv1 "modl-go/gen/modl/v1"

// Defaults returns a fresh catalog in Minecraft ordinal order.
func Defaults() []*modlv1.PunishmentType {
	dur := func(v int32, u, t string) *modlv1.DurationDetail {
		return &modlv1.DurationDetail{Value: v, Unit: u, Type: t}
	}
	lvl := func(f, m, hb *modlv1.DurationDetail) *modlv1.OffenseLevelDurations {
		return &modlv1.OffenseLevelDurations{First: f, Medium: m, Habitual: hb}
	}
	boolPtr := func(b bool) *bool { return &b }
	mk := func(ord int32, name, cat, staffDesc, playerDesc string, cust, appeal, altBlock, wipe bool, durs *modlv1.PunishmentDurations, pts *modlv1.PunishmentPoints) *modlv1.PunishmentType {
		return &modlv1.PunishmentType{
			Id:                &ord,
			Ordinal:           &ord,
			Name:              name,
			Category:          cat,
			Customizable:      &cust,
			Appealable:        &appeal,
			CanBeAltBlocking:  &altBlock,
			CanBeStatWiping:   &wipe,
			StaffDescription:  staffDesc,
			PlayerDescription: playerDesc,
			Durations:         durs,
			Points:            pts,
		}
	}
	permMute := dur(0, "", "permanent_mute")
	permBan := dur(0, "", "permanent_ban")

	securityBan := mk(3, "Security Ban", "Administrative", "Lock a compromised or suspicious account until secured", "Your account has been locked for security reasons. Please secure it and appeal.", false, true, false, false, nil, nil)
	securityBan.SingleSeverityPunishment = boolPtr(true)
	securityBan.SingleSeverityDurations = lvl(permBan, permBan, permBan)

	badUsername := mk(10, "Bad Username", "Social", "Restrict player until their offensive or impersonating username is changed", "Your username violates OrbitalSMP rules. Change your username and appeal to rejoin.", true, true, false, false, nil, &modlv1.PunishmentPoints{Low: 2, Regular: 4, Severe: 8})
	badUsername.SingleSeverityPunishment = boolPtr(true)
	badUsername.PermanentUntilUsernameChange = boolPtr(true)
	badUsername.SingleSeverityDurations = lvl(permBan, permBan, permBan)

	badSkin := mk(11, "Bad Skin", "Social", "Restrict player until their offensive or inappropriate skin/cape is changed", "Your skin violates OrbitalSMP rules. Change your skin and appeal to rejoin.", true, true, false, false, nil, &modlv1.PunishmentPoints{Low: 2, Regular: 4, Severe: 8})
	badSkin.SingleSeverityPunishment = boolPtr(true)
	badSkin.PermanentUntilSkinChange = boolPtr(true)
	badSkin.SingleSeverityDurations = lvl(permBan, permBan, permBan)

	return []*modlv1.PunishmentType{
		// Administrative Actions (0..5)
		mk(0, "Kick", "Administrative", "Kick a player from the server", "You were kicked from OrbitalSMP", false, false, false, false, nil, nil),
		mk(1, "Manual Mute", "Administrative", "Manually mute a player with a custom duration and reason", "You are muted in chat on OrbitalSMP", false, true, true, false, nil, nil),
		mk(2, "Manual Ban", "Administrative", "Manually ban a player with a custom duration and reason", "You are banned from OrbitalSMP", false, true, true, true, nil, nil),
		securityBan,
		mk(4, "Linked Ban", "Administrative", "Ban an alt account linked to an existing banned account", "Your account was banned for being linked to a punished account", false, true, true, false, nil, nil),
		mk(5, "Blacklist", "Administrative", "Permanently blacklist a player and all associated alt accounts", "You are permanently blacklisted from OrbitalSMP", false, false, true, true, nil, nil),

		// Chat & Social (6..11)
		mk(6, "Chat Abuse", "Social", "Spam, flooding, cap abuse, or disruptive chat behavior", "You were muted for Chat Abuse (spam/flooding)", true, true, true, false, &modlv1.PunishmentDurations{
			Low:     lvl(dur(30, "minutes", "mute"), dur(2, "hours", "mute"), dur(6, "hours", "mute")),
			Regular: lvl(dur(6, "hours", "mute"), dur(1, "days", "mute"), dur(3, "days", "mute")),
			Severe:  lvl(dur(3, "days", "mute"), dur(7, "days", "mute"), dur(14, "days", "mute")),
		}, &modlv1.PunishmentPoints{Low: 1, Regular: 3, Severe: 6}),
		mk(7, "Anti Social", "Social", "Harassment, hate speech, slurs, toxicity, or bullying", "You were punished for Anti-Social behavior (toxicity/harassment)", true, true, true, false, &modlv1.PunishmentDurations{
			Low:     lvl(dur(6, "hours", "mute"), dur(1, "days", "mute"), dur(3, "days", "mute")),
			Regular: lvl(dur(3, "days", "mute"), dur(7, "days", "mute"), dur(14, "days", "mute")),
			Severe:  lvl(dur(14, "days", "mute"), dur(30, "days", "mute"), permMute),
		}, &modlv1.PunishmentPoints{Low: 3, Regular: 6, Severe: 12}),
		mk(8, "Targeting", "Social", "Targeted harassment, doxxing threats, or witch-hunting", "You were punished for Targeting / Harassment", true, true, true, false, &modlv1.PunishmentDurations{
			Low:     lvl(dur(1, "days", "mute"), dur(3, "days", "mute"), dur(7, "days", "mute")),
			Regular: lvl(dur(7, "days", "mute"), dur(14, "days", "mute"), dur(30, "days", "mute")),
			Severe:  lvl(dur(30, "days", "ban"), permBan, permBan),
		}, &modlv1.PunishmentPoints{Low: 4, Regular: 8, Severe: 15}),
		mk(9, "Bad Content", "Social", "NSFW content, advertising server IPs, or scam/phishing links", "You were punished for sharing inappropriate content or advertising", true, true, true, false, &modlv1.PunishmentDurations{
			Low:     lvl(dur(6, "hours", "mute"), dur(1, "days", "mute"), dur(7, "days", "mute")),
			Regular: lvl(dur(3, "days", "mute"), dur(14, "days", "mute"), dur(30, "days", "mute")),
			Severe:  lvl(dur(14, "days", "ban"), dur(30, "days", "ban"), permBan),
		}, &modlv1.PunishmentPoints{Low: 3, Regular: 6, Severe: 12}),
		badUsername,
		badSkin,

		// Game & Account (12..17)
		mk(12, "Team Abuse", "Gameplay", "Inside-griefing teammates, cross-teaming abuse, or team rule violations", "You were banned for Team Abuse", true, true, false, false, &modlv1.PunishmentDurations{
			Low:     lvl(dur(1, "days", "ban"), dur(3, "days", "ban"), dur(7, "days", "ban")),
			Regular: lvl(dur(3, "days", "ban"), dur(7, "days", "ban"), dur(14, "days", "ban")),
			Severe:  lvl(dur(7, "days", "ban"), dur(30, "days", "ban"), permBan),
		}, &modlv1.PunishmentPoints{Low: 3, Regular: 6, Severe: 12}),
		mk(13, "Game Abuse", "Gameplay", "Bug abuse, glitching, lag machines, or spawn-trapping exploits", "You were banned for Game Abuse / Exploiting", true, true, true, false, &modlv1.PunishmentDurations{
			Low:     lvl(dur(1, "days", "ban"), dur(7, "days", "ban"), dur(14, "days", "ban")),
			Regular: lvl(dur(7, "days", "ban"), dur(14, "days", "ban"), dur(30, "days", "ban")),
			Severe:  lvl(dur(30, "days", "ban"), dur(90, "days", "ban"), permBan),
		}, &modlv1.PunishmentPoints{Low: 5, Regular: 10, Severe: 18}),
		mk(14, "Cheating", "Gameplay", "Hacked clients, KillAura, Fly, X-Ray, ESP, macros, or unfair modifications", "You were banned for Cheating / Unfair Advantage", true, true, true, true, &modlv1.PunishmentDurations{
			Low:     lvl(dur(7, "days", "ban"), dur(14, "days", "ban"), dur(30, "days", "ban")),
			Regular: lvl(dur(14, "days", "ban"), dur(30, "days", "ban"), dur(90, "days", "ban")),
			Severe:  lvl(dur(30, "days", "ban"), dur(90, "days", "ban"), permBan),
		}, &modlv1.PunishmentPoints{Low: 8, Regular: 15, Severe: 25}),
		mk(15, "Game Trading", "Gameplay", "IRL trading (RMT), real-money scamming, or payment chargebacks", "You were banned for IRL Trading / Illegal Game Trading", true, true, true, true, &modlv1.PunishmentDurations{
			Low:     lvl(dur(7, "days", "ban"), dur(30, "days", "ban"), permBan),
			Regular: lvl(dur(30, "days", "ban"), dur(90, "days", "ban"), permBan),
			Severe:  lvl(permBan, permBan, permBan),
		}, &modlv1.PunishmentPoints{Low: 10, Regular: 18, Severe: 30}),
		mk(16, "Account Abuse", "Gameplay", "Ban evasion, alt farming, or account sharing abuse", "You were banned for Account Abuse / Ban Evasion", true, true, true, false, &modlv1.PunishmentDurations{
			Low:     lvl(dur(7, "days", "ban"), dur(30, "days", "ban"), dur(90, "days", "ban")),
			Regular: lvl(dur(30, "days", "ban"), dur(90, "days", "ban"), permBan),
			Severe:  lvl(permBan, permBan, permBan),
		}, &modlv1.PunishmentPoints{Low: 8, Regular: 15, Severe: 25}),
		mk(17, "Systems Abuse", "Gameplay", "Item duplication, economy exploits, server crashing, or DDoS threats", "You were banned for Systems Abuse / Severe Exploiting", true, true, true, true, &modlv1.PunishmentDurations{
			Low:     lvl(dur(14, "days", "ban"), dur(30, "days", "ban"), permBan),
			Regular: lvl(dur(30, "days", "ban"), permBan, permBan),
			Severe:  lvl(permBan, permBan, permBan),
		}, &modlv1.PunishmentPoints{Low: 12, Regular: 20, Severe: 35}),
	}
}
