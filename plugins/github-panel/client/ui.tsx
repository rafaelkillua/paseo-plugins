import type { PluginWorkspacePanelProps } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import type { ReactNode } from "react";
import { useState } from "react";
import type { PressableStateCallbackType, ViewStyle } from "react-native";
import { Pressable, Text, View } from "react-native";
import type { CiState, ItemState, Kind, Label } from "../shared/github";

export type PluginTheme = PluginWorkspacePanelProps["theme"];

/** What a query reads: the same workspace id on another host or directory is another repository. */
export interface Scope {
	directory: string;
	hostId: string;
	workspaceId: string;
}

/** Shown only on pull requests that have runs. */
export const CI_LABELS: Record<CiState, string> = {
	passed: "CI passing",
	running: "CI running",
	failed: "CI failing",
	skipped: "CI skipped",
	none: "CI skipped or unknown",
};

export function fontSize(theme: PluginTheme) {
	return {
		sm: theme.fontSize?.sm ?? 12,
		base: theme.fontSize?.base ?? 14,
		lg: theme.fontSize?.lg ?? 16,
		code: theme.fontSize?.code ?? 12,
	};
}

export function ciColor(theme: PluginTheme, state: CiState): string {
	if (state === "passed") {
		return theme.colors.statusSuccess;
	}
	if (state === "running") {
		return theme.colors.statusWarning;
	}
	if (state === "failed") {
		return theme.colors.statusDanger;
	}
	return theme.colors.foregroundMuted;
}

/** react-native-web passes `hovered` to the style callback; React Native's types omit it. Never set on touch. */
export function hoverStyle(
	theme: PluginTheme,
	base: ViewStyle,
	idle = "transparent"
) {
	return (state: PressableStateCallbackType) => {
		const active = state.pressed || (state as { hovered?: boolean }).hovered;
		return [base, { backgroundColor: active ? theme.colors.surface2 : idle }];
	};
}

export function formatRelative(iso: string): string {
	const ms = Date.parse(iso);
	if (!Number.isFinite(ms)) {
		return "";
	}
	const min = Math.floor(Math.max(0, Date.now() - ms) / 60_000);
	if (min < 1) {
		return "now";
	}
	if (min < 60) {
		return `${min}m`;
	}
	if (min < 1440) {
		return `${Math.floor(min / 60)}h`;
	}
	if (min < 43_200) {
		return `${Math.floor(min / 1440)}d`;
	}
	return new Date(ms).toLocaleDateString("en-US", {
		day: "2-digit",
		month: "2-digit",
	});
}

export function formatDuration(sec: number): string {
	if (sec < 60) {
		return `${sec}s`;
	}
	return sec % 60 ? `${Math.floor(sec / 60)}m ${sec % 60}s` : `${sec / 60}m`;
}

export function Dot({ color }: { color: string }) {
	return (
		<View
			style={{ width: 9, height: 9, borderRadius: 999, backgroundColor: color }}
		/>
	);
}

export function Note({
	theme,
	danger,
	children,
}: {
	theme: PluginTheme;
	danger?: boolean;
	children: ReactNode;
}) {
	const color = danger
		? theme.colors.statusDanger
		: theme.colors.foregroundMuted;
	return (
		<Text style={{ color, fontSize: fontSize(theme).sm, padding: 12 }}>
			{children}
		</Text>
	);
}

export function Button({
	theme,
	label,
	icon,
	accessibilityLabel,
	onPress,
	disabled,
	danger,
}: {
	theme: PluginTheme;
	label?: string;
	/** Lucide name, drawn after the label. */
	icon?: string;
	accessibilityLabel?: string;
	onPress: () => void;
	disabled?: boolean;
	danger?: boolean;
}) {
	const size = fontSize(theme).sm;
	const color = danger ? theme.colors.statusDanger : theme.colors.foreground;
	return (
		<Pressable
			accessibilityLabel={accessibilityLabel}
			accessibilityRole="button"
			disabled={disabled}
			onPress={onPress}
			style={hoverStyle(theme, {
				flexDirection: "row",
				alignItems: "center",
				gap: 4,
				paddingHorizontal: 10,
				paddingVertical: 5,
				borderRadius: 6,
				borderWidth: 1,
				borderColor: danger ? theme.colors.statusDanger : theme.colors.surface2,
				opacity: disabled ? 0.5 : 1,
			})}
		>
			{label ? <Text style={{ color, fontSize: size }}>{label}</Text> : null}
			{icon ? <Icon color={color} name={icon} size={size + 2} /> : null}
		</Pressable>
	);
}

export function IconButton({
	theme,
	icon,
	tooltip,
	tooltipAlign = "right",
	onPress,
	disabled,
	danger,
}: {
	theme: PluginTheme;
	/** Lucide name. */
	icon: string;
	/** Tooltip and accessible name. */
	tooltip: string;
	/** Which button edge the tooltip is anchored to. */
	tooltipAlign?: "left" | "right";
	onPress: () => void;
	disabled?: boolean;
	danger?: boolean;
}) {
	const [showTooltip, setShowTooltip] = useState(false);
	const size = fontSize(theme).sm;
	const color = danger
		? theme.colors.statusDanger
		: theme.colors.foregroundMuted;
	return (
		<View style={{ position: "relative", zIndex: showTooltip ? 20 : 1 }}>
			<Pressable
				accessibilityLabel={tooltip}
				accessibilityRole="button"
				disabled={disabled}
				onBlur={() => setShowTooltip(false)}
				onFocus={() => setShowTooltip(true)}
				onHoverIn={() => setShowTooltip(true)}
				onHoverOut={() => setShowTooltip(false)}
				onPress={() => {
					setShowTooltip(false);
					onPress();
				}}
				style={hoverStyle(theme, {
					width: 28,
					height: 28,
					alignItems: "center",
					justifyContent: "center",
					borderRadius: 6,
					opacity: disabled ? 0.4 : 1,
				})}
			>
				<Icon color={color} name={icon} size={size + 2} />
			</Pressable>
			{showTooltip && !disabled ? (
				<View
					pointerEvents="none"
					style={{
						position: "absolute",
						top: 30,
						left: tooltipAlign === "left" ? 0 : undefined,
						right: tooltipAlign === "right" ? 0 : undefined,
						width: 200,
						alignItems: tooltipAlign === "left" ? "flex-start" : "flex-end",
						zIndex: 20,
					}}
				>
					<View
						style={{
							maxWidth: 200,
							paddingHorizontal: 8,
							paddingVertical: 4,
							borderWidth: 1,
							borderColor: theme.colors.surface2,
							borderRadius: 6,
							backgroundColor: theme.colors.surface1,
						}}
					>
						<Text
							style={{ color: theme.colors.foreground, fontSize: size - 1 }}
						>
							{tooltip}
						</Text>
					</View>
				</View>
			) : null}
		</View>
	);
}

/** GitHub's purple: the theme has no color for merged. */
const MERGED_COLOR = "#a371f7";

export function StateBadge({
	theme,
	kind,
	state,
}: {
	theme: PluginTheme;
	kind: Kind;
	state: ItemState;
}) {
	const size = fontSize(theme).sm - 1;
	const badge = {
		open: {
			label: "Open",
			color: theme.colors.statusSuccess,
			icon: kind === "pr" ? "GitPullRequest" : "CircleDot",
		},
		closed: {
			label: "Closed",
			color: theme.colors.statusDanger,
			icon: kind === "pr" ? "GitPullRequestClosed" : "CircleX",
		},
		merged: { label: "Merged", color: MERGED_COLOR, icon: "GitMerge" },
	}[state];
	return (
		<View
			style={{
				flexDirection: "row",
				alignItems: "center",
				gap: 4,
				paddingHorizontal: 6,
				borderRadius: 999,
				borderWidth: 1,
				borderColor: badge.color,
			}}
		>
			<Icon color={badge.color} name={badge.icon} size={size} />
			<Text style={{ color: badge.color, fontSize: size }}>{badge.label}</Text>
		</View>
	);
}

export function LabelChip({
	theme,
	label,
}: {
	theme: PluginTheme;
	label: Label;
}) {
	return (
		<Text
			style={{
				color: theme.colors.foreground,
				fontSize: fontSize(theme).sm - 1,
				paddingHorizontal: 6,
				borderRadius: 999,
				borderWidth: 1,
				borderColor: label.color ? `#${label.color}66` : theme.colors.surface2,
				backgroundColor: label.color ? `#${label.color}22` : "transparent",
			}}
		>
			{label.name}
		</Text>
	);
}
