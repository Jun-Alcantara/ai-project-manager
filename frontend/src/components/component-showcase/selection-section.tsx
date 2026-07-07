"use client";

import { Checkbox, ComboBox, Input, Label, ListBox, Radio, RadioGroup, Select, Switch } from "@heroui/react";
import { Block } from "./helpers";

export function SelectionSection() {
  return (
    <div className="grid gap-6 md:grid-cols-2">
      <Block title="Checkbox">
        <div className="flex flex-col gap-3">
          <Checkbox defaultSelected>
            <Checkbox.Content>
              <Checkbox.Control>
                <Checkbox.Indicator />
              </Checkbox.Control>
              Email notifications
            </Checkbox.Content>
          </Checkbox>
          <Checkbox>
            <Checkbox.Content>
              <Checkbox.Control>
                <Checkbox.Indicator />
              </Checkbox.Control>
              SMS notifications
            </Checkbox.Content>
          </Checkbox>
          <Checkbox isDisabled>
            <Checkbox.Content>
              <Checkbox.Control>
                <Checkbox.Indicator />
              </Checkbox.Control>
              Disabled option
            </Checkbox.Content>
          </Checkbox>
        </div>
      </Block>
      <Block title="Switch">
        <div className="flex flex-col gap-3">
          <Switch defaultSelected>
            <Switch.Content>
              <Switch.Control>
                <Switch.Thumb />
              </Switch.Control>
              Enable analytics
            </Switch.Content>
          </Switch>
          <Switch>
            <Switch.Content>
              <Switch.Control>
                <Switch.Thumb />
              </Switch.Control>
              Public project
            </Switch.Content>
          </Switch>
        </div>
      </Block>
      <Block title="Radio group">
        <RadioGroup defaultValue="weekly">
          <Label>Report frequency</Label>
          <Radio value="daily">
            <Radio.Content>
              <Radio.Control>
                <Radio.Indicator />
              </Radio.Control>
              Daily
            </Radio.Content>
          </Radio>
          <Radio value="weekly">
            <Radio.Content>
              <Radio.Control>
                <Radio.Indicator />
              </Radio.Control>
              Weekly
            </Radio.Content>
          </Radio>
          <Radio value="monthly">
            <Radio.Content>
              <Radio.Control>
                <Radio.Indicator />
              </Radio.Control>
              Monthly
            </Radio.Content>
          </Radio>
        </RadioGroup>
      </Block>
      <Block title="Select">
        <div className="max-w-xs">
          <Select placeholder="Pick a status">
            <Label>Status</Label>
            <Select.Trigger>
              <Select.Value />
              <Select.Indicator />
            </Select.Trigger>
            <Select.Popover>
              <ListBox>
                <ListBox.Item id="active" textValue="Active">
                  Active
                  <ListBox.ItemIndicator />
                </ListBox.Item>
                <ListBox.Item id="paused" textValue="Paused">
                  Paused
                  <ListBox.ItemIndicator />
                </ListBox.Item>
                <ListBox.Item id="archived" textValue="Archived">
                  Archived
                  <ListBox.ItemIndicator />
                </ListBox.Item>
              </ListBox>
            </Select.Popover>
          </Select>
        </div>
      </Block>
      <Block title="Searchable select">
        <div className="max-w-xs">
          <ComboBox>
            <Label>Framework</Label>
            <ComboBox.InputGroup>
              <Input placeholder="Search frameworks..." />
              <ComboBox.Trigger />
            </ComboBox.InputGroup>
            <ComboBox.Popover>
              <ListBox>
                <ListBox.Item id="next" textValue="Next.js">
                  Next.js
                  <ListBox.ItemIndicator />
                </ListBox.Item>
                <ListBox.Item id="remix" textValue="Remix">
                  Remix
                  <ListBox.ItemIndicator />
                </ListBox.Item>
                <ListBox.Item id="astro" textValue="Astro">
                  Astro
                  <ListBox.ItemIndicator />
                </ListBox.Item>
                <ListBox.Item id="nuxt" textValue="Nuxt">
                  Nuxt
                  <ListBox.ItemIndicator />
                </ListBox.Item>
                <ListBox.Item id="sveltekit" textValue="SvelteKit">
                  SvelteKit
                  <ListBox.ItemIndicator />
                </ListBox.Item>
              </ListBox>
            </ComboBox.Popover>
          </ComboBox>
        </div>
      </Block>
    </div>
  );
}
