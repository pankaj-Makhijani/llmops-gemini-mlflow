import { type FeedbackCategory } from "../hooks/useChat";

interface CategoryPickerProps {
  onSelect:  (category: FeedbackCategory) => void;
  onDismiss: () => void;
}

const CATEGORIES: { value: FeedbackCategory; label: string; emoji: string }[] = [
  { value: "wrong",      label: "Wrong or inaccurate", emoji: "✗" },
  { value: "harmful",    label: "Harmful or unsafe",   emoji: "⚠" },
  { value: "incomplete", label: "Incomplete answer",   emoji: "◌" },
  { value: "off-topic",  label: "Off topic",           emoji: "⊘" },
];

export function CategoryPicker({ onSelect, onDismiss }: CategoryPickerProps) {
  return (
    <div className="category-picker">
      <p className="category-picker-label">What went wrong?</p>
      <div className="category-picker-options">
        {CATEGORIES.map(cat => (
          <button
            key={cat.value}
            className="category-option"
            onClick={() => onSelect(cat.value)}
          >
            <span style={{ marginRight: 5, opacity: 0.6 }}>{cat.emoji}</span>
            {cat.label}
          </button>
        ))}
      </div>
      <button className="category-dismiss" onClick={onDismiss}>
        Skip feedback
      </button>
    </div>
  );
}