"use client";

import { Accordion, Tabs } from "@heroui/react";
import { Block } from "./helpers";

export function NavigationSection() {
  return (
    <div className="flex flex-col gap-6">
      <Block title="Tabs">
        <Tabs defaultSelectedKey="overview">
          <Tabs.List>
            <Tabs.Tab id="overview">Overview</Tabs.Tab>
            <Tabs.Tab id="activity">Activity</Tabs.Tab>
            <Tabs.Tab id="settings">Settings</Tabs.Tab>
          </Tabs.List>
          <Tabs.Panel id="overview" className="pt-4 text-sm text-muted">
            Overview content.
          </Tabs.Panel>
          <Tabs.Panel id="activity" className="pt-4 text-sm text-muted">
            Activity content.
          </Tabs.Panel>
          <Tabs.Panel id="settings" className="pt-4 text-sm text-muted">
            Settings content.
          </Tabs.Panel>
        </Tabs>
      </Block>
      <Block title="Accordion">
        <Accordion>
          <Accordion.Item id="item-1">
            <Accordion.Heading>
              <Accordion.Trigger>What is this?</Accordion.Trigger>
            </Accordion.Heading>
            <Accordion.Panel className="text-sm text-muted">
              A collapsible section of content.
            </Accordion.Panel>
          </Accordion.Item>
          <Accordion.Item id="item-2">
            <Accordion.Heading>
              <Accordion.Trigger>How does it work?</Accordion.Trigger>
            </Accordion.Heading>
            <Accordion.Panel className="text-sm text-muted">
              Click a header to expand or collapse it.
            </Accordion.Panel>
          </Accordion.Item>
        </Accordion>
      </Block>
    </div>
  );
}
