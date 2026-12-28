import type { PluginWorkspacePanelProps } from "@getpaseo/plugin/client";
import type { ReactNode } from "react";
import type { PressableStateCallbackType, ViewStyle } from "react-native";
import { Pressable, Text, View } from "react-native";
import type { CiState, Label } from "../shared/github";

export type PluginTheme = PluginWorkspacePanelProps["theme"];

export const CI_LABELS: Record<CiState, string> = {
	passed: "CI passing",
	running: "CI running",
	failed: "CI failing",
	skipped: "Skipped",
	none: "No CI",
};

export function fontSize(theme: PluginTheme) {
	return {
		sm: theme.fontSize?.sm ?? 12,
		base: theme.fontSize?.base ?? 14,
		lg: theme.fontSize?.lg ?? 16,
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
	onPress,
	disabled,
}: {
	theme: PluginTheme;
	label: string;
	onPress: () => void;
	disabled?: boolean;
}) {
	return (
		<Pressable
			accessibilityRole="button"
			disabled={disabled}
			onPress={onPress}
			style={hoverStyle(theme, {
				paddingHorizontal: 10,
				paddingVertical: 5,
				borderRadius: 6,
				borderWidth: 1,
				borderColor: theme.colors.surface2,
				opacity: disabled ? 0.5 : 1,
			})}
		>
			<Text
				style={{ color: theme.colors.foreground, fontSize: fontSize(theme).sm }}
			>
				{label}
			</Text>
		</Pressable>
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
