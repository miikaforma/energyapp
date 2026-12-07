'use client';

import { InputAdornment, TextField, type TextFieldProps } from '@mui/material';
import { useEffect, useState } from 'react';

// Fees are stored as float4, so 0.59 comes back as 0.5899999737739563.
// Six decimals is more precision than any fee needs and hides that noise.
const toText = (value: number | undefined) =>
    value === undefined || value === null || Number.isNaN(value)
        ? ''
        : String(parseFloat(value.toFixed(6))).replace('.', ',');

const parse = (text: string): number | undefined | null => {
    const normalized = text.trim().replace(',', '.');
    if (normalized === '') return undefined;
    const number = Number(normalized);
    return Number.isFinite(number) ? number : null;
};

type NumberInputProps = Omit<TextFieldProps, 'value' | 'onChange' | 'type'> & {
    value: number | undefined;
    onChange: (value: number | undefined) => void;
    unit?: string;
    /** Whole numbers only (numeric keypad without a decimal key). */
    integer?: boolean;
};

/**
 * Text field for numbers that accepts both "1,25" and "1.25" (Finnish
 * keyboards type a comma) and can be cleared without snapping to 0.
 * Reports undefined for an empty field; partial input such as "-" is kept
 * on screen but not reported.
 */
export default function NumberInput({ value, onChange, unit, integer = false, slotProps, ...props }: NumberInputProps) {
    const [text, setText] = useState(() => toText(value));

    // Follow outside changes (template loaded, field cleared by type switch).
    useEffect(() => {
        if (parse(text) !== value) setText(toText(value));
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [value]);

    return (
        <TextField
            {...props}
            value={text}
            onChange={(event) => {
                const next = event.target.value;
                setText(next);
                const parsed = parse(next);
                if (parsed !== null) onChange(parsed);
            }}
            slotProps={{
                ...slotProps,
                htmlInput: {
                    inputMode: integer ? 'numeric' : 'decimal',
                    autoComplete: 'off',
                    ...(slotProps?.htmlInput as object | undefined),
                },
                input: unit
                    ? { endAdornment: <InputAdornment position="end">{unit}</InputAdornment> }
                    : undefined,
            }}
        />
    );
}
