"use client";

import { Calendar, DateField, DatePicker, DateRangePicker, Description, Label, RangeCalendar, TimeField } from "@heroui/react";
import { Block, CalendarBody, RangeCalendarBody } from "./helpers";

export function DateTimeSection() {
  return (
    <div className="flex flex-col gap-6">
      <Block title="Date picker">
        <div className="max-w-xs">
          <DatePicker>
            <Label>Event date</Label>
            <DateField.Group className="border border-border">
              <DateField.InputContainer>
                <DateField.Input>{(segment) => <DateField.Segment segment={segment} />}</DateField.Input>
              </DateField.InputContainer>
              <DateField.Suffix>
                <DatePicker.Trigger>
                  <DatePicker.TriggerIndicator />
                </DatePicker.Trigger>
              </DateField.Suffix>
            </DateField.Group>
            <DatePicker.Popover>
              <Calendar>
                <CalendarBody />
              </Calendar>
            </DatePicker.Popover>
          </DatePicker>
        </div>
      </Block>
      <Block title="Date & time picker">
        <div className="flex max-w-md flex-wrap items-end gap-4">
          <div className="min-w-[10rem] flex-1">
            <DatePicker>
              <Label>Date</Label>
              <DateField.Group className="border border-border">
                <DateField.InputContainer>
                  <DateField.Input>{(segment) => <DateField.Segment segment={segment} />}</DateField.Input>
                </DateField.InputContainer>
                <DateField.Suffix>
                  <DatePicker.Trigger>
                    <DatePicker.TriggerIndicator />
                  </DatePicker.Trigger>
                </DateField.Suffix>
              </DateField.Group>
              <DatePicker.Popover>
                <Calendar>
                  <CalendarBody />
                </Calendar>
              </DatePicker.Popover>
            </DatePicker>
          </div>
          <TimeField className="w-32">
            <Label>Time</Label>
            <TimeField.Group className="border border-border">
              <TimeField.InputContainer>
                <TimeField.Input>{(segment) => <TimeField.Segment segment={segment} />}</TimeField.Input>
              </TimeField.InputContainer>
            </TimeField.Group>
          </TimeField>
        </div>
      </Block>
      <Block title="Time picker">
        <div className="max-w-[12rem]">
          <TimeField>
            <Label>Start time</Label>
            <TimeField.Group className="border border-border">
              <TimeField.InputContainer>
                <TimeField.Input>{(segment) => <TimeField.Segment segment={segment} />}</TimeField.Input>
              </TimeField.InputContainer>
            </TimeField.Group>
            <Description className="ps-1">24-hour or AM/PM by locale.</Description>
          </TimeField>
        </div>
      </Block>
      <Block title="Date field">
        <div className="max-w-xs">
          <DateField>
            <Label>Birthday</Label>
            <DateField.Group className="border border-border">
              <DateField.InputContainer>
                <DateField.Input>{(segment) => <DateField.Segment segment={segment} />}</DateField.Input>
              </DateField.InputContainer>
            </DateField.Group>
            <Description className="ps-1">Type or use arrow keys.</Description>
          </DateField>
        </div>
      </Block>
      <Block title="Date range picker">
        <div className="max-w-sm">
          <DateRangePicker>
            <Label>Trip dates</Label>
            <DateField.Group className="border border-border">
              <DateField.InputContainer>
                <DateField.Input slot="start">{(segment) => <DateField.Segment segment={segment} />}</DateField.Input>
                <DateRangePicker.RangeSeparator />
                <DateField.Input slot="end">{(segment) => <DateField.Segment segment={segment} />}</DateField.Input>
              </DateField.InputContainer>
              <DateField.Suffix>
                <DateRangePicker.Trigger>
                  <DateRangePicker.TriggerIndicator />
                </DateRangePicker.Trigger>
              </DateField.Suffix>
            </DateField.Group>
            <DateRangePicker.Popover>
              <RangeCalendar>
                <RangeCalendarBody />
              </RangeCalendar>
            </DateRangePicker.Popover>
          </DateRangePicker>
        </div>
      </Block>
    </div>
  );
}
