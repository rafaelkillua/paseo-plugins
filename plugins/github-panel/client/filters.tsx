import { ScrollView, TextInput } from "@getpaseo/plugin/client/ui";
import type { ReactNode } from "react";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import type { Kind, ListFilter, RepositoryRef } from "../shared/github";
import {
	LABEL_LIMIT,
	MAX_FILTER_LABELS,
	MAX_FILTER_TEXT,
	MAX_FILTER_USER,
} from "../shared/github";
import { useLabelsQuery } from "./filter-query";
import {
	countHiddenFilters,
	DEFAULT_FILTER,
	isDefaultFilter,
	toggleLabel,
} from "./filter-state";
import type { PluginTheme, Scope } from "./ui";
import { Button, fontSize, hoverStyle, LabelChip, Note } from "./ui";

const STATES: Record<Kind, ListFilter["state"][]> = {
	pr: ["open", "closed", "merged", "all"],
	issue: ["open", "closed", "all"],
};

const STATE_LABELS: Record<ListFilter["state"], string> = {
	open: "Open",
	closed: "Closed",
	merged: "Merged",
	all: "All",
};

function Toggle({
	theme,
	accessibilityLabel,
	selected,
	disabled,
	onPress,
	children,
}: {
	theme: PluginTheme;
	accessibilityLabel: string;
	selected: boolean;
	disabled?: boolean;
	onPress: () => void;
	children: ReactNode;
}) {
	return (
		<Pressable
			accessibilityLabel={accessibilityLabel}
			accessibilityRole="button"
			accessibilityState={{ selected, disabled }}
			disabled={disabled}
			onPress={onPress}
			style={hoverStyle(
				theme,
				{
					paddingHorizontal: 8,
					paddingVertical: 4,
					borderRadius: 6,
					borderWidth: 1,
					borderColor: selected
						? theme.colors.foregroundMuted
						: theme.colors.surface2,
					opacity: disabled ? 0.5 : 1,
				},
				selected ? theme.colors.surface2 : undefined
			)}
		>
			{children}
		</Pressable>
	);
}

function Field({
	theme,
	label,
	maxLength,
	placeholder,
	value,
	onChange,
}: {
	theme: PluginTheme;
	label: string;
	maxLength: number;
	placeholder: string;
	value: string;
	onChange: (value: string) => void;
}) {
	return (
		<TextInput
			accessibilityLabel={label}
			autoCapitalize="none"
			autoCorrect={false}
			maxLength={maxLength}
			onChangeText={onChange}
			placeholder={placeholder}
			placeholderTextColor={theme.colors.foregroundMuted}
			style={{
				flex: 1,
				minWidth: 0,
				borderWidth: 1,
				borderColor: theme.colors.surface2,
				borderRadius: 6,
				paddingHorizontal: 8,
				paddingVertical: 5,
				color: theme.colors.foreground,
				fontSize: fontSize(theme).sm,
			}}
			// Android draws its own underline across the bordered box.
			underlineColorAndroid="transparent"
			value={value}
		/>
	);
}

function UserField({
	theme,
	label,
	listName,
	value,
	onChange,
}: {
	theme: PluginTheme;
	label: string;
	listName: string;
	value: string;
	onChange: (value: string) => void;
}) {
	const isMe = value === "@me";
	return (
		<View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
			<Field
				label={`${label} of ${listName}`}
				maxLength={MAX_FILTER_USER}
				onChange={onChange}
				placeholder={`${label} username`}
				theme={theme}
				value={value}
			/>
			<Toggle
				accessibilityLabel={`${label} of ${listName} is me`}
				onPress={() => onChange(isMe ? "" : "@me")}
				selected={isMe}
				theme={theme}
			>
				<Text
					style={{
						color: theme.colors.foreground,
						fontSize: fontSize(theme).sm,
					}}
				>
					Me
				</Text>
			</Toggle>
		</View>
	);
}

export function LabelPicker({
	theme,
	names,
	pinned = [],
	disabled,
	limit,
	repository,
	scope,
	onToggle,
}: {
	theme: PluginTheme;
	names: string[];
	pinned?: string[];
	disabled?: boolean;
	limit?: number;
	repository: RepositoryRef;
	scope: Scope;
	onToggle: (name: string) => void;
}) {
	const { data, error } = useLabelsQuery(repository, scope);
	if (error) {
		return (
			<Note danger theme={theme}>
				Labels unavailable: {error.message}
			</Note>
		);
	}
	if (!data) {
		return <Note theme={theme}>Loading labels...</Note>;
	}
	// Keep selections removable and let editors undo removals outside the first page.
	const known = new Set(data.labels.map(({ name }) => name));
	const options = [
		...data.labels,
		...Array.from(new Set([...pinned, ...names]))
			.filter((name) => !known.has(name))
			.map((name) => ({ name, color: "" })),
	];
	if (options.length === 0) {
		return <Note theme={theme}>This repository has no labels.</Note>;
	}
	const full = limit !== undefined && names.length >= limit;
	return (
		<>
			<ScrollView
				contentContainerStyle={{
					flexDirection: "row",
					flexWrap: "wrap",
					gap: 6,
				}}
				nestedScrollEnabled
				style={{ maxHeight: 132 }}
			>
				{options.map((label) => {
					const selected = names.includes(label.name);
					return (
						<Toggle
							accessibilityLabel={`Label ${label.name}`}
							disabled={disabled || (full && !selected)}
							key={label.name}
							onPress={() => onToggle(label.name)}
							selected={selected}
							theme={theme}
						>
							<LabelChip label={label} theme={theme} />
						</Toggle>
					);
				})}
			</ScrollView>
			{data.labels.length >= LABEL_LIMIT ? (
				<Note theme={theme}>
					Only the first {LABEL_LIMIT} labels are shown.
				</Note>
			) : null}
		</>
	);
}

export function FilterBar({
	theme,
	kind,
	filter,
	repository,
	scope,
	onChange,
}: {
	theme: PluginTheme;
	kind: Kind;
	filter: ListFilter;
	repository: RepositoryRef;
	scope: Scope;
	onChange: (filter: ListFilter) => void;
}) {
	const [expanded, setExpanded] = useState(false);
	const listName = kind === "pr" ? "pull requests" : "issues";
	const hidden = countHiddenFilters(filter);
	return (
		<View style={{ gap: 8, paddingHorizontal: 10, paddingBottom: 10 }}>
			<View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
				<Field
					label={`Search ${listName}`}
					maxLength={MAX_FILTER_TEXT}
					onChange={(text) => onChange({ ...filter, text })}
					placeholder={`Search ${listName}`}
					theme={theme}
					value={filter.text}
				/>
				<Button
					accessibilityLabel={`${expanded ? "Hide" : "Show"} more filters for ${listName}`}
					icon={expanded ? "ChevronUp" : "ChevronDown"}
					label={hidden > 0 ? `Filters (${hidden})` : "Filters"}
					onPress={() => setExpanded(!expanded)}
					theme={theme}
				/>
			</View>
			<View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
				{STATES[kind].map((state) => (
					<Toggle
						accessibilityLabel={`${STATE_LABELS[state]} ${listName}`}
						key={state}
						onPress={() => onChange({ ...filter, state })}
						selected={filter.state === state}
						theme={theme}
					>
						<Text
							style={{
								color: theme.colors.foreground,
								fontSize: fontSize(theme).sm,
							}}
						>
							{STATE_LABELS[state]}
						</Text>
					</Toggle>
				))}
				{isDefaultFilter(filter) ? null : (
					<Button
						accessibilityLabel={`Clear filters for ${listName}`}
						label="Clear"
						onPress={() => onChange(DEFAULT_FILTER)}
						theme={theme}
					/>
				)}
			</View>
			{expanded ? (
				<>
					<UserField
						label="Author"
						listName={listName}
						onChange={(author) => onChange({ ...filter, author })}
						theme={theme}
						value={filter.author}
					/>
					<UserField
						label="Assignee"
						listName={listName}
						onChange={(assignee) => onChange({ ...filter, assignee })}
						theme={theme}
						value={filter.assignee}
					/>
					<LabelPicker
						limit={MAX_FILTER_LABELS}
						names={filter.labels}
						onToggle={(name) => onChange(toggleLabel(filter, name))}
						repository={repository}
						scope={scope}
						theme={theme}
					/>
				</>
			) : null}
		</View>
	);
}
